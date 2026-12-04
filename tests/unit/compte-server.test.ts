import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPort } from './port';

/*
 * Menu de l'avatar : changer son mot de passe (l'actuel est exigé ; cet appareil reste connecté, les autres non)
 * et déconnecter ses autres appareils. Serveur réel (PHP + SQLite), ignoré si PHP n'est pas installé.
 */
const hasPhp = spawnSync('php', ['-v']).status === 0;
const port = testPort(5300, 250);
const root = `http://127.0.0.1:${port}`;
let php: ChildProcess;

class Agent {
  jar = new Map<string, string>();
  async auth(action: string, body?: unknown) {
    const r = await fetch(`${root}/auth.php?action=${action}&ws=principal`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify({ ws: 'principal', ...(body as object) }) : undefined,
      headers: { 'Content-Type': 'application/json', Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';'); const [k, v] = kv.split('=');
      if (v && !/expires=Thu, 01 Jan 1970|Max-Age=0/i.test(c) && !c.includes('=deleted')) this.jar.set(k, v); else this.jar.delete(k);
    }
    return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, any> };
  }
  async sync(action: string, body?: unknown, params = '') {
    const r = await fetch(`${root}/sync.php?action=${action}&ws=principal${params}`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify({ ws: 'principal', ...(body as object) }) : undefined,
      headers: { 'Content-Type': 'application/json', Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, any> };
  }
  async connected() { return (await this.auth('status')).json.session === true; }
}

const salt = 'sel-de-test';
const hash = (p: string) => createHash('sha256').update(`${salt}:${p}`).digest('hex');
const login = async (password: string) => { const a = new Agent(); const r = await a.auth('login', { email: 'nico@exemple.org', password }); return { a, status: r.status }; };

describe.skipIf(!hasPhp)('mon compte : mot de passe et autres appareils', () => {
  const ordi = new Agent();
  beforeAll(async () => {
    const data = mkdtempSync(join(tmpdir(), 'fabcompte-'));
    php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', resolve('server')], { env: { ...process.env, FABEVENT_DATA: data, FABEVENT_CONFIG: join(data, 'absent.php') }, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { await fetch(`${root}/diag.php`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    const r = await ordi.auth('setup', { user: { id: 'admin-0001', name: 'Nico', email: 'nico@exemple.org', salt, passHash: hash('ancien-mdp'), role: 'admin', active: true } });
    expect(r.status).toBe(200);
    await ordi.auth('login', { email: 'nico@exemple.org', password: 'ancien-mdp' });
  });
  afterAll(() => { php?.kill(); });

  it('sans être connecté : refusé', async () => {
    expect((await new Agent().auth('password', { current: 'ancien-mdp', password: 'nouveau-mdp' })).status).toBe(401);
    expect((await new Agent().auth('logout_others', {})).status).toBe(401);
  });

  it('mot de passe actuel faux, trop court ou identique : refusé', async () => {
    expect((await ordi.auth('password', { current: 'faux', password: 'nouveau-mdp' })).json).toMatchObject({ error: 'bad_current' });
    expect((await ordi.auth('password', { current: 'ancien-mdp', password: 'court' })).status).toBe(400);
    expect((await ordi.auth('password', { current: 'ancien-mdp', password: 'ancien-mdp' })).status).toBe(400);
  });

  it('changé : cet appareil reste connecté, le téléphone doit se reconnecter, seul le nouveau ouvre le compte', async () => {
    const tel = (await login('ancien-mdp')).a;
    expect(await tel.connected()).toBe(true);
    const r = await ordi.auth('password', { current: 'ancien-mdp', password: 'nouveau-mdp' });
    expect(r.status).toBe(200);
    // l'appareil garde la nouvelle empreinte pour se connecter hors ligne
    expect(r.json.user).toMatchObject({ id: 'admin-0001', email: 'nico@exemple.org' });
    expect(r.json.user.passHash).not.toBe(hash('ancien-mdp'));
    expect(await ordi.connected()).toBe(true);
    expect((await ordi.auth('account')).json.account).toMatchObject({ email: 'nico@exemple.org' });
    expect(await tel.connected()).toBe(false);
    expect((await login('ancien-mdp')).status).toBe(401);
    expect((await login('nouveau-mdp')).status).toBe(200);
  });

  it('déconnecter mes autres appareils : ferme les sessions des autres, pas la sienne', async () => {
    const tel = (await login('nouveau-mdp')).a;
    const tablette = (await login('nouveau-mdp')).a;
    expect(await tel.connected()).toBe(true);
    const r = await ordi.auth('logout_others', {});
    expect(r.status).toBe(200);
    expect(r.json.closed).toBeGreaterThanOrEqual(4);   // compte + base, sur chacun des deux appareils (et la connexion du test précédent)
    expect(await tel.connected()).toBe(false);
    expect(await tablette.connected()).toBe(false);
    expect((await tel.auth('account')).json.account).toBeNull();
    expect(await ordi.connected()).toBe(true);
    expect((await ordi.auth('account')).json.account).toMatchObject({ email: 'nico@exemple.org' });
  });

  it('ma fiche technicien : lue et modifiée par lui-même (coordonnées seulement), à relire par l’administrateur', async () => {
    const U = '2026-12-01T10:00:00.000Z';
    const push = await ordi.sync('push', { changes: [
      { t: 'people', id: 'p-tech', d: { id: 'p-tech', name: 'Léa Tech', phone: '0470', email: 'lea@exemple.org', dailyRate: 300, costRate: 250, external: true, updatedAt: U }, u: U },
      { t: 'users', id: 'u-tech', d: { id: 'u-tech', name: 'Léa', email: 'lea@exemple.org', role: 'warehouse', active: true, personId: 'p-tech', salt, passHash: hash('lea-mdp-1'), updatedAt: U }, u: U },
    ] });
    expect(push.json.applied).toBe(2);
    // l'administrateur sans fiche reliée
    expect((await ordi.auth('my_person')).status).toBe(404);
    const lea = new Agent();
    expect((await lea.auth('login', { email: 'lea@exemple.org', password: 'lea-mdp-1' })).status).toBe(200);
    const got = await lea.auth('my_person');
    expect(got.json.person).toEqual({ id: 'p-tech', name: 'Léa Tech', phone: '0470', email: 'lea@exemple.org' });   // jamais ses tarifs
    expect((await lea.auth('my_person', { person: { email: 'pas-un-email' } })).status).toBe(400);
    const r = await lea.auth('my_person', { person: { phone: '+32 470 11 22 33', city: 'Namur', iban: 'BE71 0961 2345 6769', costRate: 9999, dailyRate: 1 } });
    expect(r.json).toMatchObject({ review: true, person: { phone: '+32 470 11 22 33', city: 'Namur', iban: 'BE71 0961 2345 6769' } });
    expect(r.json.changed.sort()).toEqual(['city', 'iban', 'phone']);
    const pull = await ordi.sync('pull', undefined, '&since=0');
    const p = pull.json.changes.find((c: any) => c.t === 'people' && c.id === 'p-tech').d;
    expect(p).toMatchObject({ phone: '+32 470 11 22 33', city: 'Namur', costRate: 250, dailyRate: 300 });
    expect(p.sheetReview.prev).toEqual({ phone: '0470', city: null, iban: null });
    // sans session : refusé
    expect((await new Agent().auth('my_person')).status).toBe(401);
  });
});
