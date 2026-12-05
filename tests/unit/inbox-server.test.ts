import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPort } from './port';

/*
 * Boîte des projets (inbox.php) : un faux serveur IMAP sert des mails ; le serveur FabEvent les relève,
 * les range dans le bon projet (numéro, adresse du client), met les pièces jointes dans les fichiers du projet,
 * laisse « à classer » ce qui ne correspond à rien et ignore les expéditeurs inconnus.
 */
const hasPhp = spawnSync('php', ['-v']).status === 0;
const port = testPort(6400, 300);
const root = `http://127.0.0.1:${port}`;
let php: ChildProcess;
let imap: Server;
const seen = new Set<number>();

const b64 = (s: string) => Buffer.from(s).toString('base64');
const MAILS: Record<number, string> = {
  // Cc : client connu, nom du projet dans le sujet, pièce jointe PDF au nom accentué
  1: ['From: =?UTF-8?Q?Chef?= <chef@exemple.org>', 'To: Jean <jean@client.be>', 'Cc: projets@exemple.org',
    `Subject: =?UTF-8?B?${b64('Re: Mariage été – plan')}?=`, 'Message-ID: <m1@x>', 'Date: Tue, 01 Dec 2026 10:00:00 +0100',
    'Content-Type: multipart/mixed; boundary="XX"', '', '--XX', 'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: quoted-printable', '', 'Voici le plan =C3=A9t=C3=A9.', '--XX',
    'Content-Type: application/pdf', "Content-Disposition: attachment; filename*=UTF-8''plan%20sc%C3%A8ne.pdf",
    'Content-Transfer-Encoding: base64', '', b64('%PDF-1.4 plan'), '--XX',
    'Content-Type: text/html; name="piege.html"', 'Content-Disposition: attachment; filename="piege.html"', '',
    '<script>alert(1)</script>', '--XX--', ''].join('\r\n'),
  // transfert vers projets+NUMERO@ : rangé par le numéro
  2: ['From: chef@exemple.org', 'To: projets+2026-014@exemple.org', 'Subject: Fwd: horaires', 'Message-ID: <m2@x>',
    'Content-Type: text/plain; charset=utf-8', '', '---------- Forwarded message ---------', 'De : Paul <paul@asbl.be>', '', 'Arrivée 8h.', ''].join('\r\n'),
  // client sans projet : à classer (lié au contact)
  3: ['From: chef@exemple.org', 'To: projets@exemple.org', 'Subject: Question', 'Message-ID: <m3@x>', '',
    'Mail de marie@hotel.be transféré.', ''].join('\r\n'),
  // inconnu : ignoré
  4: ['From: spam@inconnu.biz', 'To: projets@exemple.org', 'Subject: Gagnez 2026-014', 'Message-ID: <m4@x>', '', 'Pub', ''].join('\r\n'),
};

function fakeImap(): Server {
  return createServer((sock) => {
    sock.write('* OK fake IMAP\r\n');
    let buf = '';
    sock.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        const [tag, ...rest] = line.split(' ');
        const cmd = rest.join(' ');
        if (/^LOGIN /i.test(cmd)) sock.write(cmd.includes('"bon-mot-de-passe"') ? `${tag} OK\r\n` : `${tag} NO bad\r\n`);
        else if (/^UID SEARCH UNSEEN/i.test(cmd)) sock.write(`* SEARCH ${Object.keys(MAILS).filter((u) => !seen.has(+u)).join(' ')}\r\n${tag} OK\r\n`);
        else if (/^UID FETCH (\d+)/i.test(cmd)) {
          const uid = +cmd.match(/^UID FETCH (\d+)/i)![1];
          const raw = Buffer.from(MAILS[uid]);
          sock.write(`* ${uid} FETCH (UID ${uid} BODY[]<0> {${raw.length}}\r\n`); sock.write(raw); sock.write(`)\r\n${tag} OK\r\n`);
        } else if (/^UID STORE (\d+)/i.test(cmd)) { seen.add(+cmd.match(/^UID STORE (\d+)/i)![1]); sock.write(`${tag} OK\r\n`); }
        else if (/^LOGOUT/i.test(cmd)) { sock.write(`* BYE\r\n${tag} OK\r\n`); sock.end(); }
        else sock.write(`${tag} OK\r\n`);
      }
    });
    sock.on('error', () => undefined);
  });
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

describe.skipIf(!hasPhp)('boîte des projets : mails reçus rangés dans les projets', () => {
  const a = new Agent();
  const now = new Date().toISOString();
  beforeAll(async () => {
    imap = fakeImap();
    const imapPort = await new Promise<number>((r) => imap.listen(0, '127.0.0.1', () => r((imap.address() as { port: number }).port)));
    const data = mkdtempSync(join(tmpdir(), 'fabib-'));
    const cfg = join(data, 'config.php');
    const mailCfg = join(data, 'mail-config.php');
    writeFileSync(cfg, `<?php return ['super_admin' => ['email' => 'chef@exemple.org', 'password' => 'mot-de-passe-serveur', 'name' => 'Chef']];`);
    writeFileSync(mailCfg, `<?php return ['inbox' => ['address' => 'projets@exemple.org', 'host' => '127.0.0.1', 'port' => ${imapPort}, 'secure' => 'none', 'user' => 'projets@exemple.org', 'pass' => 'bon-mot-de-passe']];`);
    php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', resolve('server')], { env: { ...process.env, FABEVENT_DATA: data, FABEVENT_CONFIG: cfg, FABEVENT_MAIL_CONFIG: mailCfg }, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { await fetch(`${root}/diag.php`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    await a.req('auth.php', 'login', { email: 'chef@exemple.org', password: 'mot-de-passe-serveur' });
    await a.req('auth.php', 'admin_create', { ws: 'societe', name: 'Société', email: 'chef@exemple.org', userName: 'Chef' });
    await a.req('auth.php', 'login', { ws: 'societe', email: 'chef@exemple.org', password: 'mot-de-passe-serveur' });
    const rec = (t: string, d: Record<string, unknown>) => ({ t, id: d.id, d: { createdAt: now, updatedAt: now, ...d }, u: now });
    const push = await a.req('sync.php', 'push', { ws: 'societe', changes: [
      rec('contacts', { id: 'c1', type: 'client', company: 'Client', email: 'jean@client.be' }),
      rec('contacts', { id: 'c2', type: 'client', company: 'ASBL', email: 'x@asbl.be', persons: [{ name: 'Paul', email: 'Paul@asbl.be' }] }),
      rec('contacts', { id: 'c3', type: 'client', company: 'Hôtel', email: 'marie@hotel.be' }),
      rec('projects', { id: 'p1', number: '2026-014', name: 'Gala', clientId: 'c2', status: 'confirme', start: '2027-01-10', end: '2027-01-11' }),
      rec('projects', { id: 'p2', number: '2026-020', name: 'Mariage été', clientId: 'c1', status: 'option', start: '2027-06-01', end: '2027-06-02' }),
      rec('projects', { id: 'p3', number: '2026-021', name: 'Autre', clientId: 'c1', status: 'option', start: '2027-01-02', end: '2027-01-02' }),
    ] }, '&ws=societe');
    expect(push.status).toBe(200);
  });
  afterAll(() => { php?.kill(); imap?.close(); });

  it('sans session : refusé ; avec session : adresse de la boîte', async () => {
    expect((await new Agent().req('inbox.php', 'status', undefined, '&ws=societe')).status).toBe(401);
    expect((await a.req('inbox.php', 'status', undefined, '&ws=societe')).json).toEqual({ configured: true, address: 'projets@exemple.org' });
  });

  it('relève : 3 mails rangés, l’inconnu ignoré, tous marqués lus', async () => {
    const r = await a.req('inbox.php', 'run', {}, '&ws=societe');
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ ran: true, stored: 3, ignored: 1 });
    expect([...seen].sort()).toEqual([1, 2, 3, 4]);
    // au plus une relève par minute
    expect((await a.req('inbox.php', 'run', {}, '&ws=societe')).json).toMatchObject({ ran: false });
  });

  it('les mails arrivent par la synchronisation, dans le bon projet, pièces jointes comprises', async () => {
    const pull = await a.req('sync.php', 'pull', undefined, '&ws=societe&since=0');
    const mails = Object.fromEntries(pull.json.changes.filter((c: any) => c.t === 'mails').map((c: any) => [c.d.subject, c.d]));
    expect(mails['Re: Mariage été – plan']).toMatchObject({ incoming: true, from: 'chef@exemple.org', fromName: 'Chef', projectId: 'p2', contactId: 'c1', matchedBy: 'client', text: 'Voici le plan été.', attachments: ['plan scène.pdf', 'piege.html'] });
    expect(mails['Fwd: horaires']).toMatchObject({ projectId: 'p1', matchedBy: 'numero' });
    expect(mails['Question'].projectId).toBeUndefined();
    expect(mails['Question'].contactId).toBe('c3');
    expect(Object.keys(mails)).not.toContain('Gagnez 2026-014');
    // une pièce jointe HTML n'est jamais rangée comme une page que le navigateur exécuterait
    const trap = pull.json.changes.find((c: any) => c.t === 'files' && c.d.name === 'piege.html')?.d;
    expect(trap.type).toBe('application/octet-stream');
    expect(trap.blob.dataUrl.startsWith('data:application/octet-stream;')).toBe(true);
    const file = pull.json.changes.find((c: any) => c.t === 'files' && c.d.name === 'plan scène.pdf')?.d;
    expect(file).toMatchObject({ projectId: 'p2', name: 'plan scène.pdf', type: 'application/pdf', category: 'Mail' });
    expect(Buffer.from(file.blob.dataUrl.split(',')[1], 'base64').toString()).toBe('%PDF-1.4 plan');
  });
});
