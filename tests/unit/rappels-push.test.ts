import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createECDH, createHmac, createDecipheriv, createPublicKey, randomBytes, verify } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPort } from './port';

/*
 * Récap du matin (cron.php) et notifications sur l'appareil (push.php) : un faux service de notifications reçoit
 * les messages chiffrés (RFC 8291), on les déchiffre avec la clé de « l'appareil » et on vérifie le jeton VAPID.
 */
const hasPhp = spawnSync('php', ['-v']).status === 0;
const port = testPort(6700, 300);
const root = `http://127.0.0.1:${port}`;
let php: ChildProcess;
let svc: Server;
let svcPort = 0;
const received: { auth: string; body: Buffer }[] = [];
const data = mkdtempSync(join(tmpdir(), 'fabrap-'));
const outbox = join(data, 'outbox');
const cfg = join(data, 'config.php');
const mailCfg = join(data, 'mail-config.php');

// « appareil » : clés de l'abonnement
const ua = createECDH('prime256v1'); ua.generateKeys();
const authSecret = randomBytes(16);
const b64u = (b: Buffer) => b.toString('base64url');

const hk = (salt: Buffer, ikm: Buffer, info: Buffer, len: number) => createHmac('sha256', createHmac('sha256', salt).update(ikm).digest()).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, len);
function decrypt(body: Buffer): any {
  const salt = body.subarray(0, 16); const idlen = body[20]; const as = body.subarray(21, 21 + idlen); const ct = body.subarray(21 + idlen);
  const secret = ua.computeSecret(as);
  const ikm = hk(authSecret, secret, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), as]), 32);
  const cek = hk(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hk(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const d = createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  expect(plain[plain.length - 1]).toBe(2);
  return JSON.parse(plain.subarray(0, plain.length - 1).toString());
}
function checkVapid(header: string) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
  const [h, c, s] = m[1].split('.');
  const raw = Buffer.from(m[2], 'base64url');
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33)) }, format: 'jwk' });
  expect(verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
  expect(JSON.parse(Buffer.from(c, 'base64url').toString()).aud).toBe(`http://127.0.0.1:${svcPort}`);
}

class Agent {
  jar = new Map<string, string>();
  async req(script: string, action: string, body?: unknown, params = '') {
    const r = await fetch(`${root}/${script}?action=${action}${params}`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { 'Content-Type': 'application/json', Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';'); const [k, v] = kv.split('=');
      if (v && !/Max-Age=0/i.test(c) && !c.includes('=deleted')) this.jar.set(k, v); else this.jar.delete(k);
    }
    return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, any> };
  }
}
const env = { ...process.env, FABEVENT_DATA: data, FABEVENT_CONFIG: cfg, FABEVENT_MAIL_CONFIG: mailCfg, FABEVENT_MAIL_OUTBOX: outbox, FABEVENT_PUSH_TEST: '1' };
// lancé sans bloquer : le faux service de notifications tourne dans ce même processus
const cron = (now: string) => new Promise<any>((ok) => {
  const p = spawn('php', [resolve('server/cron.php')], { env: { ...env, FABEVENT_NOW: now } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.on('close', () => ok(JSON.parse(out)));
});
const mails = () => { try { return readdirSync(outbox).sort().map((f) => readFileSync(join(outbox, f), 'utf8')); } catch { return []; } };
const decodeMail = (eml: string) => {
  const [head, ...rest] = eml.split('\r\n\r\n');
  const to = /^To: (.+)$/m.exec(head)![1];
  return { to, text: Buffer.from(rest.join('\r\n\r\n').replace(/\s+/g, ''), 'base64').toString('utf8') };
};

describe.skipIf(!hasPhp)('rappels des tâches : récap du matin et notifications sur l’appareil', () => {
  const a = new Agent();
  beforeAll(async () => {
    svc = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => { received.push({ auth: String(req.headers.authorization), body: Buffer.concat(chunks) }); res.statusCode = req.url?.includes('perime') ? 410 : 201; res.end(); });
    });
    svcPort = await new Promise<number>((r) => svc.listen(0, '127.0.0.1', () => r((svc.address() as { port: number }).port)));
    writeFileSync(cfg, `<?php return ['super_admin' => ['email' => 'chef@exemple.org', 'password' => 'mot-de-passe-serveur', 'name' => 'Chef']];`);
    writeFileSync(mailCfg, `<?php return ['cronKey' => 'une-cle-de-cron-assez-longue'];`);
    php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', resolve('server')], { env, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { await fetch(`${root}/diag.php`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    await a.req('auth.php', 'login', { email: 'chef@exemple.org', password: 'mot-de-passe-serveur' });
    await a.req('auth.php', 'admin_create', { ws: 'societe', name: 'Société', email: 'chef@exemple.org', userName: 'Chef' });
    await a.req('auth.php', 'login', { ws: 'societe', email: 'chef@exemple.org', password: 'mot-de-passe-serveur' });
    const now = new Date().toISOString();
    const rec = (t: string, d: Record<string, unknown>) => ({ t, id: d.id, d: { createdAt: now, updatedAt: now, ...d }, u: now });
    const push = await a.req('sync.php', 'push', { ws: 'societe', changes: [
      rec('settings', { id: 'main', company: { name: 'FABRI' }, notifEmail: 'bureau@exemple.org', taskRemindDays: 1, digestHour: 7 }),
      rec('people', { id: 'h', name: 'Hugo', email: 'hugo@exemple.org', dailyRate: 0 }),
      rec('projects', { id: 'p1', number: '2030-001', name: 'Gala', status: 'confirme', start: '2030-01-20T08:00', end: '2030-01-21T23:00', tasks: [
        { id: 't1', text: 'Envoyer le devis', done: false, due: '2030-01-14' },
        { id: 't2', text: 'Commander les barrières', done: false, due: '2030-01-15', assignee: 'Hugo' },
        { id: 't3', text: 'Réserver le camion', done: false, rel: { days: -4, base: 'start' } },
        { id: 't4', text: 'Plan de feu', done: false, due: '2030-01-20' },
        { id: 't5', text: 'Déjà fait', done: true, due: '2030-01-10' },
      ] }),
      rec('tasks', { id: 'f1', text: 'Assurance du dépôt', done: false, due: '2030-01-15', assignee: 'Chef' }),
    ] }, '&ws=societe');
    expect(push.status).toBe(200);
  });
  afterAll(() => { php?.kill(); svc?.close(); });

  it('appareil : clé publique, abonnement (adresses locales refusées), essai chiffré et signé', async () => {
    const k = await a.req('push.php', 'key', undefined, '&ws=societe');
    expect(Buffer.from(k.json.publicKey, 'base64url').length).toBe(65);
    const keys = { p256dh: b64u(ua.getPublicKey()), auth: b64u(authSecret) };
    expect((await a.req('push.php', 'subscribe', { endpoint: 'https://127.0.0.1/x', keys }, '&ws=societe')).status).toBe(400);
    expect((await a.req('push.php', 'subscribe', { endpoint: `http://127.0.0.1:${svcPort}/push/appareil`, keys }, '&ws=societe')).json).toEqual({ ok: true });
    expect((await new Agent().req('push.php', 'key', undefined, '&ws=societe')).status).toBe(401);
    const t = await a.req('push.php', 'test', {}, '&ws=societe');
    expect(t.json.sent).toBe(1);
    const last = received.at(-1)!;
    checkVapid(last.auth);
    expect(decrypt(last.body)).toMatchObject({ title: 'FabEvent', body: 'Les notifications marchent sur cet appareil.' });
  });

  it('cron.php par adresse : clé exigée', async () => {
    expect((await fetch(`${root}/cron.php`)).status).toBe(403);
    expect((await fetch(`${root}/cron.php?key=mauvaise-cle-de-cron-xx`)).status).toBe(403);
    expect((await fetch(`${root}/cron.php?key=une-cle-de-cron-assez-longue`)).status).toBe(200);
  });

  it('récap : pas avant l’heure, puis une fois par jour (bureau, personne chargée, appareil)', async () => {
    expect((await cron('2030-01-15T06:30')).digest.societe).toBeUndefined();
    const before = mails().length;
    const n = received.length;
    const r = await cron('2030-01-15T07:05');
    expect(r.digest.societe).toMatchObject({ tasks: 4, emails: 3, push: 1 });
    const sent = mails().slice(before).map(decodeMail);
    const bureau = sent.find((m) => m.to === 'bureau@exemple.org')!.text;
    expect(bureau).toContain('En retard :\n- [2030-001 Gala] Envoyer le devis (prévue lun. 14/01)');
    expect(bureau).toContain("Aujourd'hui :\n- Assurance du dépôt — Chef\n- [2030-001 Gala] Commander les barrières — Hugo");
    expect(bureau).toContain('- Assurance du dépôt — Chef');
    expect(bureau).toContain('À venir :\n- [2030-001 Gala] Réserver le camion (mer. 16/01)');
    expect(bureau).not.toContain('Plan de feu');
    expect(bureau).not.toContain('Déjà fait');
    const hugo = sent.find((m) => m.to === 'hugo@exemple.org')!.text;
    expect(hugo).toContain('Bonjour Hugo,');
    expect(hugo).toContain('Commander les barrières');
    expect(hugo).not.toContain('Envoyer le devis');
    // compte FabEvent « Chef » : ses tâches à lui seulement
    const chef = sent.find((m) => m.to === 'chef@exemple.org')!.text;
    expect(chef).toContain('Assurance du dépôt');
    expect(chef).not.toContain('barrières');
    // appareil de « Chef » : ses tâches et celles qui ne sont à personne, pas celles de Hugo
    const msg = decrypt(received[n].body);
    expect(msg.title).toBe("Tâches : 1 aujourd'hui, 1 en retard, 1 à venir");
    expect(msg.body).toContain('Assurance du dépôt');
    expect(msg.body).not.toContain('barrières');
    // une seule fois par jour
    expect((await cron('2030-01-15T09:00')).digest.societe).toBeUndefined();
    expect(mails().length).toBe(before + 3);
  });

  it('statut de la tâche planifiée et abonnement périmé retiré', async () => {
    const st = await a.req('push.php', 'status', undefined, '&ws=societe');
    expect(st.json.digestDay).toBe('2030-01-15');
    expect(st.json.cronAt).toBeTruthy();
    const keys = { p256dh: b64u(ua.getPublicKey()), auth: b64u(authSecret) };
    await a.req('push.php', 'subscribe', { endpoint: `http://127.0.0.1:${svcPort}/push/perime`, keys }, '&ws=societe');
    expect((await a.req('push.php', 'test', {}, '&ws=societe')).json.sent).toBe(1);
    expect((await a.req('push.php', 'test', {}, '&ws=societe')).json.sent).toBe(1);
    expect(received.filter((x) => x.body.length).length).toBeGreaterThan(0);
  });
});
