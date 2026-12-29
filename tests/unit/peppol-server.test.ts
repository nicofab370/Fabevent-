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
    kids.push(spawn('php', ['-S', `127.0.0.1:${port}`, '-t', resolve('server')], { env: { ...process.env, FABEVENT_DATA: data, FABEVENT_CONFIG: join(data, 'absent.php'), FABEVENT_RECOMMAND_API: `http://127.0.0.1:${rcPort}` }, stdio: 'ignore' }));
    for (const u of [`${root}/diag.php`, `http://127.0.0.1:${rcPort}/`]) for (let i = 0; i < 50; i++) { try { await fetch(u); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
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
