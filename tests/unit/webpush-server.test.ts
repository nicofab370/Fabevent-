import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify, type ECDH } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPort } from './port';

/*
 * Notifications push sans dépendance (server/_webpush.php) et rappels « Mes prestations » (prestations-cron.php) :
 *  - le message chiffré par PHP (RFC 8291, aes128gcm) est déchiffré ici avec node:crypto ;
 *  - le jeton VAPID (JWT ES256) est vérifié avec la clé publique donnée par push.php ;
 *  - la tâche planifiée envoie un rappel UNIQUE par presta (mail + push), relance le lendemain à 9 h,
 *    écarte les abonnements expirés (410). Ignoré si PHP n'est pas installé.
 */
const hasPhp = spawnSync('php', ['-v']).status === 0;
const port = testPort(7300, 300);
const root = `http://127.0.0.1:${port}`;
let php: ChildProcess;
let pushSrv: Server;
let pushPort = 0;
let outbox = '';
const CRON = 'cle-de-tache-planifiee-0123456789';

const b64u = (b: Buffer) => b.toString('base64url');

/** Abonnement d'un « navigateur » : clé ECDH P-256 + secret d'authentification. */
function browser(): { ecdh: ECDH; pub: Buffer; auth: Buffer } {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { ecdh, pub: ecdh.getPublicKey(), auth: randomBytes(16) };
}

/** Déchiffre un message aes128gcm (RFC 8291 / 8188) comme le ferait le navigateur. */
function decrypt(body: Buffer, b: { ecdh: ECDH; pub: Buffer; auth: Buffer }): string {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const keyid = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  expect(rs).toBe(4096);
  expect(idlen).toBe(65);
  const secret = b.ecdh.computeSecret(keyid);
  const ikm = Buffer.from(hkdfSync('sha256', secret, b.auth, Buffer.concat([Buffer.from('WebPush: info\0'), b.pub, keyid]), 32));
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  expect(plain[plain.length - 1]).toBe(2); // délimiteur du dernier enregistrement
  return plain.subarray(0, plain.length - 1).toString('utf8');
}

/** Vérifie l'en-tête « vapid t=<JWT>, k=<clé> » ; renvoie les revendications du jeton. */
function checkVapid(header: string, key: string, aud: string) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header);
  expect(m).not.toBeNull();
  expect(m![2]).toBe(key);
  const [h, c, s] = m![1].split('.');
  const raw = Buffer.from(key, 'base64url');
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33)) }, format: 'jwk' });
  expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
  expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
  const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
  expect(claims.aud).toBe(aud);
  expect(claims.exp).toBeGreaterThan(Date.now() / 1000);
  return claims;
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

describe.skipIf(!hasPhp)('Web Push sans dépendance : chiffrement RFC 8291 (PHP → Node)', () => {
  it('un message chiffré par PHP se déchiffre avec node:crypto ; deux envois = deux chiffrés différents', () => {
    const data = mkdtempSync(join(tmpdir(), 'fabwp-'));
    const b = browser();
    const msg = JSON.stringify({ title: 'Prestation à compléter', body: 'Société – 10/12/2026 : remplis ta presta ✓', url: 'https://x/#/prestations/p1' });
    const code = `require ${JSON.stringify(resolve('server/_webpush.php'))}; [, $m, $p, $a] = $argv; echo base64_encode(fe_webpush_encrypt($m, $p, $a)), "\\n", base64_encode(fe_webpush_encrypt($m, $p, $a));`;
    const r = spawnSync('php', ['-r', code, '--', msg, b64u(b.pub), b64u(b.auth)], { env: { ...process.env, FABEVENT_DATA: data }, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    const [one, two] = r.stdout.trim().split('\n').map((x) => Buffer.from(x, 'base64'));
    expect(one.equals(two)).toBe(false); // sel et clé éphémère tirés au hasard
    expect(decrypt(one, b)).toBe(msg);
    expect(decrypt(two, b)).toBe(msg);
  });

  it('signature ES256 : DER converti en R||S (64 octets) vérifiable ; clés VAPID gardées dans le dossier privé', () => {
    const data = mkdtempSync(join(tmpdir(), 'fabwp-'));
    const code = `require ${JSON.stringify(resolve('server/_webpush.php'))}; echo fe_vapid_auth('https://push.example.org/abc/def', 'mailto:moi@exemple.org'), "\\n", fe_vapid()['public'];`;
    const run = () => spawnSync('php', ['-r', code], { env: { ...process.env, FABEVENT_DATA: data }, encoding: 'utf8' });
    const r = run();
    expect(r.status, r.stderr).toBe(0);
    const [auth, key] = r.stdout.trim().split('\n');
    expect(checkVapid(auth, key, 'https://push.example.org').sub).toBe('mailto:moi@exemple.org');
    expect(Buffer.from(key, 'base64url')).toHaveLength(65);
    expect(existsSync(join(data, 'webpush-vapid.json'))).toBe(true);
    // la même clé au prochain appel
    expect(run().stdout.trim().split('\n')[1]).toBe(key);
  });
});

describe.skipIf(!hasPhp)('rappels « Mes prestations » : push.php et prestations-cron.php', () => {
  const a = new Agent();
  const phone = browser();
  const received: { path: string; headers: Record<string, string | string[] | undefined>; body: Buffer }[] = [];
  // 10/12/2026 20:00 à Bruxelles (19:00 UTC)
  const NOW = Date.UTC(2026, 11, 10, 19, 0) / 1000;
  const mails = () => (existsSync(outbox) ? readdirSync(outbox) : []).filter((f) => f.endsWith('.eml')).map((f) => {
    const raw = readFileSync(join(outbox, f), 'utf8');
    const [head, body] = raw.split('\r\n\r\n');
    return { head, text: Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8') };
  });
  const cron = (params = '') => fetch(`${root}/prestations-cron.php?key=${CRON}${params}`).then(async (r) => ({ status: r.status, json: await r.json() }));

  beforeAll(async () => {
    pushSrv = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        received.push({ path: req.url || '', headers: req.headers, body: Buffer.concat(chunks) });
        res.statusCode = req.url?.startsWith('/gone') ? 410 : 201;
        res.end();
      });
    });
    pushPort = await new Promise<number>((r) => pushSrv.listen(0, '127.0.0.1', () => r((pushSrv.address() as { port: number }).port)));
    const data = mkdtempSync(join(tmpdir(), 'fabcron-'));
    outbox = join(data, 'mails');
    const cfg = join(data, 'config.php');
    const mailCfg = join(data, 'mail-config.php');
    writeFileSync(cfg, `<?php return ['app_url' => 'https://fabri.test/fabevent', 'super_admin' => ['email' => 'chef@exemple.org', 'password' => 'mot-de-passe-serveur', 'name' => 'Chef']];`);
    writeFileSync(mailCfg, `<?php return ['replyTo' => 'chef@exemple.org', 'inbox' => ['cronKey' => '${CRON}']];`);
    php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', resolve('server')], {
      env: { ...process.env, FABEVENT_DATA: data, FABEVENT_CONFIG: cfg, FABEVENT_MAIL_CONFIG: mailCfg, FABEVENT_MAIL_OUTBOX: outbox, FABEVENT_WEBPUSH_TEST: '1' },
      stdio: 'ignore',
    });
    for (let i = 0; i < 50; i++) { try { await fetch(`${root}/diag.php`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    await a.req('auth.php', 'login', { email: 'chef@exemple.org', password: 'mot-de-passe-serveur' });
    await a.req('auth.php', 'admin_create', { ws: 'societe', name: 'Société', email: 'chef@exemple.org', userName: 'Chef' });
    expect((await a.req('auth.php', 'login', { ws: 'societe', email: 'chef@exemple.org', password: 'mot-de-passe-serveur' })).status).toBe(200);
    const u = '2026-12-01T10:00:00.000Z';
    const rec = (t: string, d: Record<string, unknown>) => ({ t, id: d.id, d: { createdAt: u, updatedAt: u, ...d }, u });
    const presta = (id: string, status: string, start: string, end: string, extra: Record<string, unknown> = {}) =>
      rec('prestations', { id, status, start, end, title: `Job ${id}`, days: [], source: 'manuel', ...extra });
    const push = await a.req('sync.php', 'push', { ws: 'societe', changes: [
      rec('settings', { id: 'main', company: { name: 'Société' }, notifEmail: 'bureau@exemple.org', presta: {
        reminderEmail: 'moi@exemple.org',
        pushSubscriptions: [
          { endpoint: `http://127.0.0.1:${pushPort}/ok/1`, keys: { p256dh: b64u(phone.pub), auth: b64u(phone.auth) }, device: 'iPhone', createdAt: u },
          { endpoint: `http://127.0.0.1:${pushPort}/gone/1`, keys: { p256dh: b64u(phone.pub), auth: b64u(phone.auth) }, device: 'Ancien', createdAt: u },
          { endpoint: 'http://ailleurs.example.org/x', keys: { p256dh: b64u(phone.pub), auth: b64u(phone.auth) }, createdAt: u },
        ] } }),
      rec('contacts', { id: 'c1', type: 'client', company: 'Son & Lumière' }),
      presta('p1', 'planifiee', '2026-12-10T08:00', '2026-12-10T18:00', { contactId: 'c1' }),
      // fin réelle : dernier jour qui finit après minuit
      presta('p2', 'a_completer', '2026-12-09T20:00', '2026-12-09T23:00', { days: [{ id: 'd', date: '2026-12-09', start: '20:00', end: '02:00' }] }),
      presta('p3', 'a_trier', '2026-12-10T10:00', '2026-12-10T12:00'),
      presta('p4', 'completee', '2026-12-10T08:00', '2026-12-10T12:00'),
      presta('p5', 'planifiee', '2026-12-11T08:00', '2026-12-11T18:00'),   // à venir
      presta('p6', 'planifiee', '2026-11-20T08:00', '2026-11-20T18:00'),   // trop ancienne
      presta('p7', 'ignoree', '2026-12-10T08:00', '2026-12-10T12:00'),
    ] }, '&ws=societe');
    expect(push.status).toBe(200);
  });
  afterAll(() => { php?.kill(); pushSrv?.close(); });

  it('push.php : session administrateur exigée ; clé VAPID publique (65 octets)', async () => {
    expect((await new Agent().req('push.php', 'key', undefined, '&ws=societe')).status).toBe(401);
    const r = await a.req('push.php', 'key', undefined, '&ws=societe');
    expect(r.status).toBe(200);
    expect(Buffer.from(r.json.key, 'base64url')).toHaveLength(65);
    expect(r.json.dead).toEqual([]);
    expect(r.json.cronAt).toBe('');
  });

  it('push.php test : message déchiffrable, VAPID valide, TTL et Urgency ; abonnement 410 noté expiré ; http hors test refusé', async () => {
    const key = (await a.req('push.php', 'key', undefined, '&ws=societe')).json.key;
    received.length = 0;
    const r = await a.req('push.php', 'test', { ws: 'societe', action: 'test' });
    expect(r.json).toEqual({ sent: 1, failed: 1, dead: 1, total: 3 });
    const ok = received.find((x) => x.path === '/ok/1')!;
    expect(ok.headers['content-encoding']).toBe('aes128gcm');
    expect(ok.headers.ttl).toBe('86400');
    expect(ok.headers.urgency).toBe('high');
    checkVapid(String(ok.headers.authorization), key, `http://127.0.0.1:${pushPort}`);
    expect(JSON.parse(decrypt(ok.body, phone))).toMatchObject({ title: 'FabEvent', tag: 'fabevent-test' });
    expect((await a.req('push.php', 'key', undefined, '&ws=societe')).json.dead).toEqual([`http://127.0.0.1:${pushPort}/gone/1`]);
    // l'abonnement expiré n'est plus jamais utilisé
    received.length = 0;
    expect((await a.req('push.php', 'test', { ws: 'societe', action: 'test' })).json).toMatchObject({ sent: 1, total: 2 });
    expect(received.map((x) => x.path)).toEqual(['/ok/1']);
  });

  it('tâche planifiée : clé exigée (même contrôle que inbox.php)', async () => {
    expect((await fetch(`${root}/prestations-cron.php`)).status).toBe(403);
    expect((await fetch(`${root}/prestations-cron.php?key=mauvaise-cle-0123456789`)).status).toBe(403);
  });

  it('un rappel unique par presta terminée : mail avec lien direct + push ; rien pour les autres', async () => {
    received.length = 0;
    const r = await cron(`&now=${NOW}`);
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ok: true, bases: 1, reminders: 3, mails: 3, pushes: 3 });
    const m = mails();
    expect(m.map((x) => /To: (.*)/.exec(x.head)![1]).every((t) => t === 'moi@exemple.org')).toBe(true);
    const p1 = m.find((x) => x.text.includes('Job p1'))!;
    expect(p1.text).toContain('Son & Lumière');
    expect(p1.text).toContain('https://fabri.test/fabevent/#/prestations/p1');
    expect(m.some((x) => x.text.includes('#/prestations/p2'))).toBe(true);
    expect(m.find((x) => x.text.includes('Job p3'))!.text).toContain('Était-ce une presta ?');
    for (const id of ['p4', 'p5', 'p6', 'p7']) expect(m.some((x) => x.text.includes(`Job ${id}`)), id).toBe(false);
    const pushes = received.map((x) => JSON.parse(decrypt(x.body, phone)));
    expect(pushes.map((x) => x.tag).sort()).toEqual(['presta-tri:p3', 'presta:p1', 'presta:p2']);
    expect(pushes.find((x) => x.tag === 'presta:p1').url).toBe('https://fabri.test/fabevent/#/prestations/p1');
    // second passage : rien de plus
    received.length = 0;
    expect((await cron(`&now=${NOW + 300}`)).json).toMatchObject({ reminders: 0 });
    expect(received).toHaveLength(0);
    expect(mails()).toHaveLength(3);
    // l'application sait que le serveur envoie les rappels (pas de second mail)
    expect((await a.req('push.php', 'key', undefined, '&ws=societe')).json.cronAt).not.toBe('');
  });

  it('relance unique le lendemain à 9 h si toujours pas complétée (pas pour les événements à trier)', async () => {
    // 11/12 8:30 à Bruxelles : pas encore
    expect((await cron(`&now=${Date.UTC(2026, 11, 11, 7, 30) / 1000}`)).json.reminders).toBe(0);
    // 11/12 9:30 : relance de p1 (fin le 10/12 à 18 h) et de p2 (fin le 10/12 à 2 h, après minuit)
    const r = await cron(`&now=${Date.UTC(2026, 11, 11, 8, 30) / 1000}`);
    expect(r.json.reminders).toBe(2);
    const relances = mails().filter((x) => x.text.includes("n'est toujours pas complétée"));
    expect(relances.map((x) => (/#\/prestations\/(p\d)/.exec(x.text) || [])[1]).sort()).toEqual(['p1', 'p2']);
    expect((await cron(`&now=${Date.UTC(2026, 11, 11, 9, 0) / 1000}`)).json.reminders).toBe(0);
  });
});
