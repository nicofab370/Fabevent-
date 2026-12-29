import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { peppolBlocker } from '../../src/peppol';
import { testPort } from './port';

/*
 * Envoi Peppol par Recommand (api/peppol.php) : clé gardée sur le serveur, administrateurs seulement.
 * Serveur réel (PHP + SQLite) et faux Recommand ; ignoré si PHP n'est pas installé.
 */
const hasPhp = spawnSync('php', ['-v']).status === 0;
const port = testPort(8700, 250);
const rcPort = testPort(9000, 250);
const root = `http://127.0.0.1:${port}`;
const kids: ChildProcess[] = [];

class Agent {
  jar = new Map<string, string>();
  async req(script: string, action: string, body?: object) {
    const r = await fetch(`${root}/${script}?action=${action}&ws=principal`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify({ ws: 'principal', ...body }) : undefined,
      headers: { 'Content-Type': 'application/json', Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v && v !== 'deleted') this.jar.set(k, v); else this.jar.delete(k); }
    const text = await r.text();
    return { status: r.status, text, json: JSON.parse(text || '{}') as Record<string, any> };
  }
}
const hash = (p: string) => createHash('sha256').update(`sel:${p}`).digest('hex');
const U = '2026-12-01T10:00:00.000Z';

describe.skipIf(!hasPhp)('Peppol : clé Recommand sur le serveur', () => {
  const admin = new Agent();
  const depot = new Agent();
  const setVat = (vatNumber: string, u: string) => admin.req('sync.php', 'push', { changes: [{ t: 'settings', id: 'main', d: { id: 'main', company: { name: 'Ma Boîte', vatNumber }, updatedAt: u }, u }] });
  beforeAll(async () => {
    const data = mkdtempSync(join(tmpdir(), 'fabpeppol-'));
    kids.push(spawn('php', ['-S', `127.0.0.1:${rcPort}`, resolve('tests/fixtures/recommand.php')], { stdio: 'ignore' }));
    kids.push(spawn('php', ['-S', `127.0.0.1:${port}`, '-t', resolve('server')], { env: { ...process.env, PHP_CLI_SERVER_WORKERS: '4', FABEVENT_DATA: data, FABEVENT_CONFIG: join(data, 'absent.php'), FABEVENT_RECOMMAND_API: `http://127.0.0.1:${rcPort}` }, stdio: 'ignore' }));
    for (const u of [`${root}/diag.php`, `http://127.0.0.1:${rcPort}/`]) for (let i = 0; i < 50; i++) { try { await fetch(u); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    await fetch(`http://127.0.0.1:${rcPort}/__reset`);
    await admin.req('auth.php', 'setup', { user: { id: 'admin-0001', name: 'Nico', email: 'nico@exemple.org', salt: 'sel', passHash: hash('mdp-admin'), role: 'admin', active: true } });
    await admin.req('auth.php', 'login', { email: 'nico@exemple.org', password: 'mdp-admin' });
    await admin.req('sync.php', 'push', { changes: [{ t: 'users', id: 'u-depot', d: { id: 'u-depot', name: 'Dépôt', email: 'depot@exemple.org', role: 'warehouse', active: true, salt: 'sel', passHash: hash('mdp-depot'), updatedAt: U }, u: U }] });
    expect((await setVat('BE 0123.456.749', U)).json.applied).toBe(1);
    expect((await depot.req('auth.php', 'login', { email: 'depot@exemple.org', password: 'mdp-depot' })).status).toBe(200);
  });
  afterAll(() => { kids.forEach((k) => k.kill()); });

  it('sans session ou sans être administrateur : refusé', async () => {
    for (const [a, code] of [[new Agent(), 401], [depot, 403]] as const) {
      expect((await a.req('peppol.php', 'status')).status).toBe(code);
      expect((await a.req('peppol.php', 'key', { key: 'key_reelle', secret: 'secret_bon' })).status).toBe(code);
      expect((await a.req('peppol.php', 'forget', {})).status).toBe(code);
      expect((await a.req('peppol.php', 'send', { doc: 'x' })).status).toBe(code);
      expect((await a.req('peppol.php', 'resolve', { doc: 'x', sent: true })).status).toBe(code);
      expect((await a.req('peppol.php', 'doc&doc=x')).status).toBe(code);
    }
  });

  it('mauvais secret, droits manquants ou réponse douteuse : rien n’est enregistré', async () => {
    expect((await admin.req('peppol.php', 'key', { key: 'key_reelle', secret: 'secret_faux' })).json).toMatchObject({ error: 'refused' });
    const r = await admin.req('peppol.php', 'key', { key: 'key_sansdroit', secret: 'secret_bon' });
    expect(r.json.error).toBe('permissions');
    expect(r.json.detail).toContain('Send documents');
    // impossible de savoir si c'est une clé de test : on ne devine pas
    expect((await admin.req('peppol.php', 'key', { key: 'key_panne', secret: 'secret_bon' })).status).toBe(502);
    expect((await admin.req('peppol.php', 'status')).json.configured).toBe(false);
  });

  it('clé réelle : la bonne société est retrouvée par son n° de TVA, la clé ne ressort jamais', async () => {
    const r = await admin.req('peppol.php', 'key', { key: 'key_reelle', secret: 'secret_bon' });
    expect(r.json).toMatchObject({ configured: true, test: false, keyHint: 'elle', company: { name: 'Ma Boîte SRL', number: '0123456749', verified: true, receives: false } });
    expect(peppolBlocker(r.json as any)).toBeNull();
    for (const t of [r.text, (await admin.req('peppol.php', 'status')).text, (await admin.req('peppol.php', 'check')).text, (await admin.req('sync.php', 'pull&since=0')).text]) {
      expect(t).not.toContain('secret_bon'); expect(t).not.toContain('key_reelle');
    }
  });

  it('clé de test : signalée ; identité non vérifiée : bloquant seulement avec une vraie clé', async () => {
    const t = (await admin.req('peppol.php', 'key', { key: 'key_playground', secret: 'secret_bon' })).json;
    expect(t.test).toBe(true);
    expect(peppolBlocker(t as any)).toBeNull();
    const n = (await admin.req('peppol.php', 'key', { key: 'key_recoit', secret: 'secret_bon' })).json;
    expect(n).toMatchObject({ test: false, company: { verified: false, receives: true } });
    expect(peppolBlocker(n as any)).toContain('vérifié ton identité');
  });

  /* ---------- envois ---------- */
  const xml = (n: string) => `<Invoice><cbc:ID>${n}</cbc:ID></Invoice>`;
  const addDoc = (id: string, type = 'facture') => admin.req('sync.php', 'push', { changes: [{ t: 'docs', id, d: { id, type, number: 'F-' + id, updatedAt: U }, u: U }] });
  const send = (id: string, to: string, n = 'F-' + id) => admin.req('peppol.php', 'send', { doc: id, recipient: to, xml: xml(n) });
  const state = async (id: string) => (await admin.req('peppol.php', 'doc&doc=' + id)).json.send;
  const received = async (n: string) => ((await (await fetch(`http://127.0.0.1:${rcPort}/__docs`)).json()) as { number: string }[]).filter((d) => d.number === n).length;
  const key = (k: string) => admin.req('peppol.php', 'key', { key: k, secret: 'secret_bon' });

  it('client joignable ou non', async () => {
    await key('key_reelle');
    expect((await admin.req('peppol.php', 'recipient&id=0208:0123456848')).json.reachable).toBe(true);
    expect((await admin.req('peppol.php', 'recipient&id=0208:1234567894')).json.reachable).toBe(false);
    expect((await admin.req('peppol.php', 'recipient&id=nimporte')).status).toBe(400);
  });

  it('envoi : en attente, puis livrée ; jamais une deuxième fois', async () => {
    await addDoc('d1');
    expect((await send('d1', '0208:0123456848')).json.send).toMatchObject({ state: 'attente', test: false, number: 'F-d1' });
    expect((await send('d1', '0208:0123456848')).status).toBe(409);
    expect((await state('d1')).state).toBe('livree');
    expect((await send('d1', '0208:0123456848')).json).toMatchObject({ error: 'already', send: { state: 'livree' } });
    await key('key_playground');   // même en repassant en mode test
    expect((await send('d1', '0208:0123456848')).status).toBe(409);
    await key('key_reelle');
    expect(await received('F-d1')).toBe(1);
  });

  it('deux clics au même moment : un seul envoi', async () => {
    await addDoc('d2');
    const r = await Promise.all([send('d2', '0208:1000000004'), send('d2', '0208:1000000004')]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await received('F-d2')).toBe(1);
  });

  it('réponse perdue : retrouvée chez Recommand, ou renvoyée sous la même clé', async () => {
    await addDoc('d3'); await addDoc('d4');
    expect((await send('d3', '0208:1000000001')).json.send.state).toBe('livree');
    expect((await send('d4', '0208:1000000002')).json.send.state).toBe('inconnue');
    expect((await state('d4')).state).toBe('inconnue');
    expect((await send('d4', '0208:1000000002')).json.send.state).toBe('attente');
    expect(await received('F-d3')).toBe(1);
    expect(await received('F-d4')).toBe(1);
  });

  it('refus : rien n’est parti, raison en français, nouvel essai possible', async () => {
    await addDoc('d5');
    expect((await send('d5', '0208:1234567894')).json.send).toMatchObject({ state: 'refusee', error: 'Ce client n\'est pas inscrit sur Peppol.' });
    const r = (await send('d5', '0208:1000000005')).json.send;
    expect(r.state).toBe('refusee');
    expect(r.error).toContain('BR-16');
    expect((await send('d5', '0208:0123456848')).json.send.state).toBe('attente');
    expect(await received('F-d5')).toBe(1);
  });

  it('échec arrivé après coup : signalé ; renvoi seulement après confirmation', async () => {
    await addDoc('d6');
    await send('d6', '0208:1000000003');
    expect(await state('d6')).toMatchObject({ state: 'echec', error: expect.stringContaining('Le point d\'accès du client a refusé la facture.') });
    expect((await send('d6', '0208:0123456848')).status).toBe(409);
    expect((await admin.req('peppol.php', 'resolve', { doc: 'd6', sent: false })).json.send.state).toBe('refusee');
    expect((await send('d6', '0208:0123456848')).json.send.state).toBe('attente');
    expect((await admin.req('peppol.php', 'resolve', { doc: 'd6', sent: false })).status).toBe(409);
  });

  it('envoi de test : n’empêche pas le vrai envoi', async () => {
    await addDoc('d7');
    await key('key_playground');
    expect((await send('d7', '0208:0123456848')).json.send).toMatchObject({ state: 'attente', test: true });
    expect((await send('d7', '0208:0123456848')).status).toBe(200);
    await key('key_reelle');
    expect(await state('d7')).toBeNull();
    expect((await send('d7', '0208:0123456848')).json.send).toMatchObject({ state: 'attente', test: false });
  });

  it('facture inconnue, fichier d’une autre facture, devis, société non vérifiée : refusés', async () => {
    await addDoc('d8'); await addDoc('d9', 'devis');
    expect((await send('absente', '0208:0123456848')).status).toBe(404);
    expect((await send('d9', '0208:0123456848')).status).toBe(404);
    expect((await send('d8', '0208:0123456848', 'F-autre')).json.error).toBe('mismatch');
    await key('key_recoit');
    expect((await send('d8', '0208:0123456848')).json.error).toBe('not_ready');
    expect(await received('F-d8')).toBe(0);
  });

  it('n° de TVA changé dans les Paramètres : l’ancienne société n’est plus retenue', async () => {
    await setVat('BE0888888895', '2026-12-02T10:00:00.000Z');
    const s = (await admin.req('peppol.php', 'status')).json;
    expect(s.company).toBeNull();
    expect(peppolBlocker(s as any)).toContain('0888888895');
  });

  it('clé oubliée', async () => {
    expect((await admin.req('peppol.php', 'forget', {})).status).toBe(200);
    expect((await admin.req('peppol.php', 'status')).json).toEqual({ ok: true, configured: false });
  });
});
