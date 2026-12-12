import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPort } from './port';

/*
 * Super admin défini dans fabevent-config.php ('super_admin' => [email, password]) : il se connecte même quand
 * le serveur n'a aucune base, crée les bases, et personne d'autre ne peut prendre le serveur une fois les bases supprimées.
 */
const hasPhp = spawnSync('php', ['-v']).status === 0;
const port = testPort(8400, 300); // plage à part (securite.test.ts utilise 6000-6299)
const root = `http://127.0.0.1:${port}`;
let php: ChildProcess;

class Agent {
  jar = new Map<string, string>();
  auth(action: string, body?: unknown, params = '') { return this.req('auth.php', action, body, params); }
  sync(action: string, body?: unknown, params = '') { return this.req('sync.php', action, body, params); }
  async req(script: string, action: string, body?: unknown, params = '') {
    const r = await fetch(`${root}/${script}?action=${action}${params}`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { 'Content-Type': 'application/json', Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';'); const [k, v] = kv.split('=');
      if (v && !/expires=Thu, 01 Jan 1970|Max-Age=0/i.test(c) && !c.includes('=deleted')) this.jar.set(k, v); else this.jar.delete(k);
    }
    return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, any> };
  }
}

describe.skipIf(!hasPhp)('super admin défini dans fabevent-config.php', () => {
  const sa = new Agent();
  beforeAll(async () => {
    const data = mkdtempSync(join(tmpdir(), 'fabsa-'));
    const cfg = join(data, 'config.php');
    writeFileSync(cfg, `<?php return ['super_admin' => ['email' => 'Chef@Exemple.org', 'password' => 'mot-de-passe-serveur', 'name' => 'Chef']];`);
    php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', resolve('server')], { env: { ...process.env, FABEVENT_DATA: data, FABEVENT_CONFIG: cfg }, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { await fetch(`${root}/diag.php`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  });
  afterAll(() => { php?.kill(); });

  it('serveur sans aucune base : l’écran propose la connexion, la création libre est fermée', async () => {
    const st = await new Agent().auth('status', undefined, '&ws=principal');
    expect(st.json).toMatchObject({ users: false, accounts: true, setup: 'code' });
    const pirate = await new Agent().auth('setup', { ws: 'principal', user: { id: 'pirate-01', email: 'pirate@exemple.org', salt: 's', passHash: 'a'.repeat(64) } });
    expect(pirate.status).toBe(401);
  });
  it('mauvais mot de passe refusé ; bon mot de passe = compte super admin sans base', async () => {
    expect((await new Agent().auth('login', { email: 'chef@exemple.org', password: 'faux-mot-de-passe' })).status).toBe(401);
    const r = await sa.auth('login', { email: 'CHEF@exemple.org', password: 'mot-de-passe-serveur' });
    expect(r.status).toBe(200);
    expect(r.json.account).toMatchObject({ email: 'chef@exemple.org', superAdmin: true });
    expect(r.json.bases).toEqual([]);
  });
  it('crée une base et la supprime ; la base supprimée ne se reprend pas par « premier compte »', async () => {
    const c = await sa.auth('admin_create', { ws: 'societe', name: 'Société', email: 'chef@exemple.org', userName: 'Chef' });
    expect(c.status).toBe(200);
    expect((await sa.auth('account')).json.bases.map((b: { ws: string }) => b.ws)).toEqual(['societe']);
    expect((await sa.auth('delete_base', { ws: 'societe', confirm: 'societe' })).status).toBe(200);
    const st = await new Agent().auth('status', undefined, '&ws=societe');
    expect(st.json).toMatchObject({ deleted: true, accounts: true });
    const again = await new Agent().auth('setup', { ws: 'societe', user: { id: 'pirate-02', email: 'pirate@exemple.org', salt: 's', passHash: 'a'.repeat(64) }, code: 'X' });
    expect(again.status).toBe(409);
    // le super admin la recrée
    expect((await sa.auth('admin_create', { ws: 'societe', name: 'Société', email: 'chef@exemple.org' })).status).toBe(200);
  });
  it('après la connexion, l’appareil renvoie sa fiche avec le mot de passe du compte : la session reste ouverte', async () => {
    const log = await sa.auth('login', { ws: 'societe', email: 'chef@exemple.org', password: 'mot-de-passe-serveur' });
    const u = log.json.user;
    expect(u?.passHash).toMatch(/^[a-f0-9]{64}$/);
    expect((await sa.sync('ping', undefined, '&ws=societe')).status).toBe(200);
    const t = new Date(Date.now() + 1000).toISOString();
    expect((await sa.sync('push', { ws: 'societe', changes: [{ t: 'users', id: u.id, d: { ...u, updatedAt: t }, u: t }] })).status).toBe(200);
    expect((await sa.sync('ping', undefined, '&ws=societe')).status).toBe(200);
  });
  it('un administrateur ordinaire n’est pas super admin', async () => {
    expect((await sa.auth('admin_create', { ws: 'autre', name: 'Autre', email: 'paul@exemple.org' })).status).toBe(200);
    expect((await new Agent().auth('admin_bases')).status).toBe(403);
  });
});
