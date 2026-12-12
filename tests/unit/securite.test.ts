import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPort } from './port';

/*
 * Tests d'attaque sur le vrai serveur (PHP + SQLite) : chaque test joue le rôle d'un attaquant
 * (utilisateur d'une autre base, magasinier, visiteur sans compte, site tiers) et vérifie que
 * l'attaque échoue. Ignoré si PHP n'est pas installé.
 */
const hasPhp = spawnSync('php', ['-v']).status === 0;
const port = testPort(6000, 300);
const root = `http://127.0.0.1:${port}`;
const rmPort = testPort(8000, 300); // plage à part : jamais le port d’un autre serveur de test lancé en même temps
let php: ChildProcess;
let fakeRentman: ChildProcess;
let data = '';
let outbox = '';

/** faux Rentman : un document HTML piégé et un PDF sur l'adresse de l'API */
const FAKE_RENTMAN = `<?php
$p = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($p === '/files/piege.html') { header('Content-Type: text/html'); echo '<script>parent.vole=document.cookie</script>'; exit; }
if ($p === '/files/image.svg') { header('Content-Type: image/svg+xml'); echo '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'; exit; }
if ($p === '/files/1.pdf') { header('Content-Type: application/pdf'); echo '%PDF-test'; exit; }
header('Content-Type: application/json');
if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer bon-jeton') { http_response_code(401); echo '{}'; exit; }
echo json_encode(['data' => []]);
`;

type Res = { status: number; json: any; text: string; headers: Headers };
class Agent {
  jar = new Map<string, string>();
  cookies() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  keep(r: Response) {
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';'); const [k, v] = kv.split('=');
      if (v && !/expires=Thu, 01 Jan 1970|Max-Age=0/i.test(c) && !c.includes('=deleted')) this.jar.set(k, v); else this.jar.delete(k);
    }
  }
  async raw(path: string, init: RequestInit = {}): Promise<Res> {
    const r = await fetch(`${root}/${path}`, { redirect: 'manual', ...init, headers: { Cookie: this.cookies(), ...(init.headers as Record<string, string> || {}) } });
    this.keep(r);
    const text = await r.text();
    let json: any = {}; try { json = JSON.parse(text); } catch { /* page HTML */ }
    return { status: r.status, json, text, headers: r.headers };
  }
  req(script: string, action: string, body?: unknown, params = '') {
    return this.raw(`${script}?action=${action}${params}`, body ? { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {});
  }
  sync(action: string, body?: unknown, params = '') { return this.req('sync.php', action, body, params); }
  auth(action: string, body?: unknown, params = '') { return this.req('auth.php', action, body, params); }
}

const salt = 'sel-securite';
const hash = (p: string, s = salt) => createHash('sha256').update(`${s}:${p}`).digest('hex');
const U = '2030-01-01T10:00:00.000Z';
const user = (id: string, email: string, role: string, pass?: string) => ({ id, name: id, email, role, active: true, salt, ...(pass ? { passHash: hash(pass) } : {}), updatedAt: U });
/** exécute du PHP avec la bibliothèque du serveur (mêmes données) */
const phpRun = (code: string) => spawnSync('php', ['-r', `require '${resolve('server/_fabevent.php')}'; ${code}`], { env: { ...process.env, FABEVENT_DATA: data }, encoding: 'utf8' }).stdout;
const resetLimits = () => phpRun("fe_db()->exec('DELETE FROM login_fails');");
/** emails écrits par le serveur (texte décodé) */
const mails = () => (existsSync(outbox) ? readdirSync(outbox) : []).filter((f) => f.endsWith('.eml')).map((f) => {
  const raw = readFileSync(join(outbox, f), 'utf8');
  const body = raw.split(/\r?\n\r?\n/).slice(1).join('\n');
  return raw + '\n' + Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
});
/** requête avec un en-tête Host choisi (fetch l'interdit) */
const withHost = (path: string, host: string, body: string) => new Promise<number>((ok, ko) => {
  const r = request({ host: '127.0.0.1', port, path, method: 'POST', headers: { Host: host, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode || 0)); });
  r.on('error', ko); r.end(body);
});

describe.skipIf(!hasPhp)('sécurité : tentatives d’attaque sur le serveur', () => {
  const boss = new Agent();      // administrateur de « principal » (super admin du serveur)
  const pirate = new Agent();    // administrateur d'une autre base
  const mag = new Agent();       // magasinier de « principal »

  beforeAll(async () => {
    data = mkdtempSync(join(tmpdir(), 'fabsecu-'));
    outbox = join(data, 'mails');
    writeFileSync(join(data, 'faux-rentman.php'), FAKE_RENTMAN);
    fakeRentman = spawn('php', ['-S', `127.0.0.1:${rmPort}`, join(data, 'faux-rentman.php')], { stdio: 'ignore' });
    php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', resolve('server')], {
      env: { ...process.env, FABEVENT_DATA: data, FABEVENT_MAIL_OUTBOX: outbox, FABEVENT_RENTMAN_API: `http://127.0.0.1:${rmPort}`, FABEVENT_OAUTH_GOOGLE_CLIENT_ID: 'id-test' },
      stdio: 'ignore',
    });
    for (let i = 0; i < 50; i++) { try { await fetch(`${root}/diag.php`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    // la base « principal » et son administrateur
    expect((await boss.auth('setup', { ws: 'principal', user: user('boss-0001', 'boss@exemple.org', 'admin', 'patron-1234') })).status).toBe(200);
    // une autre base, avec son propre administrateur
    expect((await boss.auth('admin_create', { ws: 'pirate', name: 'Pirate', email: 'pirate@exemple.org', userName: 'Pirate' })).status).toBe(200);
    phpRun("fe_set_password('pirate@exemple.org', 'pirate-1234');");
    expect((await pirate.auth('login', { email: 'pirate@exemple.org', password: 'pirate-1234' })).status).toBe(200);
    // un magasinier dans « principal » (mot de passe choisi par son administrateur)
    expect((await boss.sync('push', { ws: 'principal', changes: [{ t: 'users', id: 'mag-0001', d: user('mag-0001', 'mag@exemple.org', 'warehouse', 'magasin-1234'), u: U }] })).status).toBe(200);
    expect((await mag.auth('login', { ws: 'principal', email: 'mag@exemple.org', password: 'magasin-1234' })).status).toBe(200);
    expect((await boss.sync('push', { ws: 'principal', changes: [{ t: 'contacts', id: 'secret-1', d: { id: 'secret-1', company: 'Client confidentiel', updatedAt: U }, u: U }] })).status).toBe(200);
  });
  afterAll(() => { php?.kill(); fakeRentman?.kill(); });

  const pull = async (a: Agent, ws = 'principal') => (await a.sync('pull', undefined, `&ws=${ws}&since=0`)).json.changes as { t: string; id: string; d: any }[];

  it('sans connexion, ou avec un faux cookie : rien n’est lisible', async () => {
    const anon = new Agent();
    expect((await anon.sync('pull', undefined, '&ws=principal&since=0')).status).toBe(401);
    anon.jar.set('fe_principal', 'a'.repeat(64));
    anon.jar.set('feacct', 'b'.repeat(64));
    expect((await anon.sync('pull', undefined, '&ws=principal&since=0')).status).toBe(401);
    for (const s of ['mail.php?action=status&ws=principal', 'rentman.php?action=status&ws=principal', 'mcp.php?action=tokens&ws=principal', 'lookup.php?ws=principal&vat=BE0417497106'])
      expect((await new Agent().raw(s)).status).toBe(401);
  });

  it('cookies de session : HttpOnly et SameSite (illisibles par un script, pas envoyés par un autre site)', async () => {
    const r = await fetch(`${root}/auth.php?action=login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: 'principal', email: 'mag@exemple.org', password: 'magasin-1234' }) });
    const cs = r.headers.getSetCookie();
    expect(cs.length).toBeGreaterThan(0);
    for (const c of cs) { expect(c).toMatch(/HttpOnly/i); expect(c).toMatch(/SameSite=(Lax|Strict)/i); }
  });

  it('une autre base : la session de « pirate » ne permet ni de lire ni d’écrire dans « principal »', async () => {
    expect((await pirate.sync('pull', undefined, '&ws=principal&since=0')).status).toBe(401);
    // autorisé sur sa base, mais le corps vise « principal » : refusé
    const r = await pirate.sync('push', { ws: 'principal', changes: [{ t: 'contacts', id: 'secret-1', d: { id: 'secret-1', company: 'Piraté', updatedAt: '2031-01-01T00:00:00.000Z' }, u: '2031-01-01T00:00:00.000Z' }] }, '&ws=pirate');
    expect(r.status).toBe(400);
    expect((await pirate.sync('next', { ws: 'principal', key: 'F', min: 1 }, '&ws=pirate')).status).toBe(400);
    expect((await pull(boss)).find((c) => c.id === 'secret-1')!.d.company).toBe('Client confidentiel');
    expect((await pull(pirate, 'pirate')).some((c) => c.id === 'secret-1')).toBe(false);
  });

  it('un magasinier ne se donne pas les droits d’administrateur et ne touche pas aux autres comptes', async () => {
    const later = '2031-02-01T00:00:00.000Z';
    await mag.sync('push', { ws: 'principal', changes: [
      { t: 'users', id: 'mag-0001', d: { ...user('mag-0001', 'mag@exemple.org', 'admin'), passHash: hash('magasin-1234'), updatedAt: later }, u: later },
      { t: 'users', id: 'boss-0001', d: { ...user('boss-0001', 'boss@exemple.org', 'admin', 'vole-1234'), name: 'Piraté', updatedAt: later }, u: later },
      { t: 'users', id: 'nouveau-1', d: { ...user('nouveau-1', 'complice@exemple.org', 'admin', 'complice-1234') }, u: later },
    ] });
    const users = (await pull(boss)).filter((c) => c.t === 'users');
    expect(users.find((c) => c.id === 'mag-0001')!.d.role).toBe('warehouse');
    expect(users.find((c) => c.id === 'boss-0001')!.d.name).not.toBe('Piraté');
    expect(users.some((c) => c.id === 'nouveau-1')).toBe(false);
    expect((await new Agent().auth('login', { email: 'boss@exemple.org', password: 'vole-1234' })).status).toBe(401);
    expect((await new Agent().auth('login', { email: 'complice@exemple.org', password: 'complice-1234' })).status).toBe(401);
    // suppression d'un autre compte : refusée
    await mag.sync('push', { ws: 'principal', changes: [{ t: 'users', id: 'boss-0001', d: null, u: '2031-03-01T00:00:00.000Z' }] });
    expect((await pull(boss)).find((c) => c.id === 'boss-0001')!.d).not.toBeNull();
    // il garde sa session : la fiche n'a pas changé de mot de passe
    expect((await mag.sync('ping', undefined, '&ws=principal')).status).toBe(200);
    resetLimits();
  });

  it('un magasinier ne change ni l’IBAN de la société, ni les gabarits, ni une facture, ni l’équipe', async () => {
    const t1 = '2031-05-01T00:00:00.000Z', t2 = '2031-05-02T00:00:00.000Z';
    await boss.sync('push', { ws: 'principal', changes: [
      { t: 'settings', id: 'main', d: { id: 'main', company: { name: 'Fab', iban: 'BE68539007547034' }, counters: { 'F-2031': 3 }, updatedAt: t1 }, u: t1 },
      { t: 'docs', id: 'fact-1', d: { id: 'fact-1', type: 'facture', number: 'F-1', total: 100, updatedAt: t1 }, u: t1 },
      { t: 'people', id: 'tech-1', d: { id: 'tech-1', name: 'Tech', rate: 30, updatedAt: t1 }, u: t1 },
    ] });
    await mag.sync('push', { ws: 'principal', changes: [
      { t: 'settings', id: 'main', d: { id: 'main', company: { name: 'Fab', iban: 'BE00 PIRATE' }, templates: { html: { layout: '<img src=x onerror=alert(1)>' } }, counters: { 'F-2031': 4 }, updatedAt: t2 }, u: t2 },
      { t: 'docs', id: 'fact-1', d: { id: 'fact-1', type: 'facture', number: 'F-1', total: 1, updatedAt: t2 }, u: t2 },
      { t: 'docs', id: 'fact-pirate', d: { id: 'fact-pirate', type: 'facture', number: 'F-999', updatedAt: t2 }, u: t2 },
      { t: 'people', id: 'tech-1', d: { id: 'tech-1', name: 'Tech', rate: 300, updatedAt: t2 }, u: t2 },
      { t: 'equipment', id: 'eq-mag', d: { id: 'eq-mag', name: 'Projecteur ajouté par le magasin', updatedAt: t2 }, u: t2 },
    ] });
    const all = await pull(boss);
    const set = all.find((c) => c.t === 'settings')!.d;
    expect(set.company.iban).toBe('BE68539007547034');
    expect(set.templates).toBeUndefined();
    expect(set.counters['F-2031']).toBe(4);          // la numérotation, elle, suit
    expect(all.find((c) => c.id === 'fact-1')!.d.total).toBe(100);
    expect(all.some((c) => c.id === 'fact-pirate')).toBe(false);
    expect(all.find((c) => c.id === 'tech-1')!.d.rate).toBe(30);
    expect(all.some((c) => c.id === 'eq-mag')).toBe(true); // son travail (matériel) passe
  });

  it('mots de passe et secrets MFA des autres jamais envoyés aux appareils', async () => {
    const users = (await pull(mag)).filter((c) => c.t === 'users' && c.id !== 'mag-0001');
    expect(users.length).toBeGreaterThan(0);
    for (const c of users) for (const k of ['passHash', 'salt', 'totpSecret', 'totpOn']) expect(c.d).not.toHaveProperty(k);
  });

  it('un administrateur ne choisit pas le mot de passe d’une personne qui a déjà un compte (ni de ses autres bases)', async () => {
    // « pirate » ajoute le patron de « principal » à sa base avec un mot de passe de son choix
    const later = '2031-04-01T00:00:00.000Z';
    await pirate.sync('push', { ws: 'pirate', changes: [{ t: 'users', id: 'piege-1', d: { ...user('piege-1', 'boss@exemple.org', 'admin', 'piege-1234'), totpOn: true, totpSecret: 'JBSWY3DPEHPK3PXP' }, u: later }] });
    const piege = (await pull(pirate, 'pirate')).find((c) => c.id === 'piege-1');
    expect(piege?.d.passHash).toBeUndefined();
    expect(piege?.d.totpSecret).toBeUndefined();
    expect((await new Agent().auth('login', { email: 'boss@exemple.org', password: 'piege-1234' })).status).toBe(401);
    expect((await new Agent().auth('login', { email: 'boss@exemple.org', password: 'patron-1234' })).status).toBe(200);
    // même chose pour un utilisateur invité sans mot de passe encore (compte d'une autre base)
    expect((await boss.auth('admin_member', { ws: 'principal', email: 'invite@exemple.org', name: 'Invité', role: 'warehouse' })).status).toBe(200);
    await pirate.sync('push', { ws: 'pirate', changes: [{ t: 'users', id: 'piege-2', d: user('piege-2', 'invite@exemple.org', 'admin', 'piege-1234'), u: later }] });
    expect((await new Agent().auth('login', { email: 'invite@exemple.org', password: 'piege-1234' })).status).toBe(401);
    resetLimits();
  });

  it('formulaires envoyés par un autre site (CSRF) : seules les requêtes JSON sont acceptées', async () => {
    const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
    expect((await boss.raw('sync.php?action=push&ws=principal', { method: 'POST', headers: form, body: 'x=1' })).status).toBe(415);
    expect((await boss.raw('auth.php?action=logout&ws=principal', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"all":true}' })).status).toBe(415);
    expect((await boss.raw('rentman.php?action=forget&ws=principal', { method: 'POST', headers: form, body: 'ws=principal' })).status).toBe(415);
    expect((await boss.raw('mcp.php?action=create&ws=principal', { method: 'POST', headers: form, body: 'label=x' })).status).toBe(415);
    expect((await boss.raw('mail.php?action=send&ws=principal', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(415);
    expect((await boss.raw('public.php?action=reset_request', { method: 'POST', headers: form, body: 'invite=principal&email=x@exemple.org' })).status).not.toBe(500);
    // la session du patron est toujours ouverte
    expect((await boss.sync('ping', undefined, '&ws=principal')).status).toBe(200);
  });

  it('force brute : un compte est bloqué après 10 essais ratés, même avec le bon mot de passe ensuite', async () => {
    resetLimits();
    for (let i = 0; i < 10; i++) expect((await new Agent().auth('login', { email: 'mag@exemple.org', password: 'essai-' + i })).status).toBe(401);
    expect((await new Agent().auth('login', { email: 'mag@exemple.org', password: 'magasin-1234' })).status).toBe(429);
    // mot de passe démesuré : refusé sans calcul
    resetLimits();
    expect((await new Agent().auth('login', { email: 'mag@exemple.org', password: 'x'.repeat(100000) })).status).toBe(401);
    // le blocage vise aussi le compte, quelle que soit l'adresse IP (clé du compte en base)
    resetLimits();
    phpRun("for ($i = 0; $i < 10; $i++) fe_db()->prepare('INSERT INTO login_fails (ip, t) VALUES (?, ?)')->execute([fe_who('mag@exemple.org'), time()]);");
    expect((await new Agent().auth('login', { email: 'mag@exemple.org', password: 'magasin-1234' })).status).toBe(429);
    resetLimits();
  });

  it('mot de passe oublié : le lien envoyé ne peut pas être détourné vers un autre site (en-tête Host)', async () => {
    resetLimits();
    const before = mails().length;
    expect(await withHost('/public.php?action=reset_request', 'attaquant.example', JSON.stringify({ email: 'mag@exemple.org' }))).toBe(200);
    const sent = mails().slice(before);
    expect(sent.length).toBe(1);
    expect(sent[0]).not.toContain('attaquant.example');
    expect(sent[0]).toMatch(/public\.php\?pw=[a-f0-9]{48}/);
    expect(sent[0]).toContain(`${root}/public.php?pw=`);
    // adresse retenue : celle du super admin connecté, pas celle d'une requête anonyme
    expect(phpRun("echo fe_db()->query(\"SELECT v FROM meta WHERE k = 'app_url'\")->fetchColumn();")).toBe(root);
  });

  it('mot de passe oublié : pas d’avalanche d’emails, réponse identique que le compte existe ou non', async () => {
    resetLimits();
    const before = mails().length;
    const answers = new Set<string>();
    for (let i = 0; i < 6; i++) answers.add((await new Agent().raw('public.php?action=reset_request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'mag@exemple.org' }) })).text);
    answers.add((await new Agent().raw('public.php?action=reset_request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'personne@exemple.org' }) })).text);
    expect(mails().length - before).toBeLessThanOrEqual(3);
    expect([...answers]).toEqual(['{"ok":true}']);
    // jokers SQL dans l'email : aucun compte trouvé « par ressemblance »
    resetLimits();
    const b2 = mails().length;
    await new Agent().raw('public.php?action=reset_request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'm%@exemple.org' }) });
    await new Agent().raw('public.php?action=reset_request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: '_ag@exemple.org' }) });
    expect(mails().length).toBe(b2);
    resetLimits();
  });

  it('lien de réinitialisation : un jeton inventé ou réutilisé ne sert à rien', async () => {
    expect((await new Agent().raw('public.php?pw=' + 'a'.repeat(48))).status).toBeGreaterThanOrEqual(400);
    expect((await new Agent().raw("public.php?pw=' OR '1'='1")).status).toBeGreaterThanOrEqual(400);
  });

  it('devis en ligne protégé : le mot de passe ne se devine pas à force d’essais', async () => {
    resetLimits();
    const tok = 'Devis' + 'x'.repeat(20);
    await boss.sync('push', { ws: 'principal', changes: [{ t: 'docs', id: 'dv-1', d: { id: 'dv-1', type: 'devis', number: 'D-1', publicToken: tok, publicPassword: 'Secret-42', lines: [], updatedAt: U }, u: U }] });
    const form = { 'Content-Type': 'application/x-www-form-urlencoded' };
    for (let i = 0; i < 10; i++) expect((await new Agent().raw(`public.php?d=${tok}`, { method: 'POST', headers: form, body: 'pw=essai' + i })).status).toBe(403);
    expect((await new Agent().raw(`public.php?d=${tok}`, { method: 'POST', headers: form, body: 'pw=Secret-42' })).status).toBe(429);
    resetLimits();
    expect((await new Agent().raw(`public.php?d=${tok}`, { method: 'POST', headers: form, body: 'pw=Secret-42' })).status).toBe(303);
  });

  it('pages publiques : le texte saisi est échappé (pas d’injection de script)', async () => {
    const tok = 'Xss' + 'y'.repeat(20);
    const evil = '<script>window.vole=1</script><img src=x onerror=alert(1)>';
    await boss.sync('push', { ws: 'principal', changes: [{ t: 'docs', id: 'dv-xss', d: { id: 'dv-xss', type: 'devis', number: evil, publicToken: tok, lines: [], snapshot: { title: evil, clientName: evil }, updatedAt: U }, u: U }] });
    const r = await new Agent().raw(`public.php?d=${tok}`);
    expect(r.status).toBe(200);
    expect(r.text).not.toContain('<script>window.vole');
    expect(r.text).not.toContain('<img src=x onerror');
    expect(r.text).toContain('&lt;script&gt;');
    for (const q of ['d', 'm', 's', 'r', 'o', 'cal', 'pw']) {
      const x = await new Agent().raw(`public.php?${q}=${encodeURIComponent('"><script>alert(1)</script>')}`);
      expect(x.text).not.toContain('<script>alert(1)</script>');
      expect(x.status).toBeLessThan(500);
    }
  });

  it('injection SQL : noms de base, emails et jetons piégés refusés sans erreur', async () => {
    for (const ws of ["principal' OR '1'='1", 'principal;DROP TABLE changes', '../../etc/passwd', 'principal%00'])
      expect([400, 401]).toContain((await boss.sync('pull', undefined, `&ws=${encodeURIComponent(ws)}&since=0`)).status);
    expect((await new Agent().auth('login', { email: "' OR 1=1 --", password: "' OR '1'='1" })).status).toBe(401);
    expect((await boss.sync('pull', undefined, "&ws=principal&since=0 OR 1=1")).status).toBe(200);
    expect((await new Agent().raw("public.php?d=' OR 1=1 --")).status).toBe(404);
    // la base est intacte
    expect((await pull(boss)).find((c) => c.id === 'secret-1')).toBeTruthy();
    resetLimits();
  });

  it('import Rentman : un fichier HTML ou SVG relayé ne s’exécute jamais sur l’adresse de l’appli ; pas d’autre site', async () => {
    expect((await boss.req('rentman.php', 'key', { ws: 'principal', key: 'bon-jeton' }, '&ws=principal')).status).toBe(200);
    for (const f of ['piege.html', 'image.svg']) {
      const r = await boss.raw(`rentman.php?action=file&ws=principal&url=${encodeURIComponent('/files/' + f)}`);
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toBe('application/octet-stream');
      expect(r.headers.get('content-disposition')).toMatch(/attachment/);
      expect(r.headers.get('content-security-policy')).toMatch(/sandbox/);
    }
    const pdf = await boss.raw(`rentman.php?action=file&ws=principal&url=${encodeURIComponent('/files/1.pdf')}`);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    for (const u of ['http://169.254.169.254/latest/meta-data/', 'https://attaquant.example/x', 'file:///etc/passwd', `http://127.0.0.1:${port}/diag.php`])
      expect((await boss.raw(`rentman.php?action=file&ws=principal&url=${encodeURIComponent(u)}`)).status).toBe(400);
    // seul un administrateur lit Rentman
    expect((await mag.raw('rentman.php?action=status&ws=principal')).status).toBe(403);
  });

  it('recherche de fiches techniques : jamais d’adresse du réseau local ou du serveur (SSRF)', async () => {
    for (const u of [`http://127.0.0.1:${port}/diag.php`, 'http://localhost/', 'http://169.254.169.254/', 'http://[::1]/', 'http://10.0.0.1/', 'file:///etc/passwd', 'http://0.0.0.0/'])
      expect((await boss.raw(`lookup.php?ws=principal&img=${encodeURIComponent(u)}`)).status).toBe(404);
    const out = spawnSync('php', ['-r', `require '${resolve('server/_specs.php')}'; foreach (['127.0.0.1','::ffff:127.0.0.1','10.1.2.3','172.16.0.1','192.168.1.1','169.254.169.254','100.64.0.1','0.0.0.0','::1','fd00::1','fe80::1','224.0.0.1','8.8.8.8','2a00:1450:4007:80e::200e'] as $ip) echo $ip, '=', fe_public_ip($ip) ? 1 : 0, ' ';`], { encoding: 'utf8' }).stdout.trim();
    expect(out).toBe('127.0.0.1=0 ::ffff:127.0.0.1=0 10.1.2.3=0 172.16.0.1=0 192.168.1.1=0 169.254.169.254=0 100.64.0.1=0 0.0.0.0=0 ::1=0 fd00::1=0 fe80::1=0 224.0.0.1=0 8.8.8.8=1 2a00:1450:4007:80e::200e=1');
  });

  it('diagnostic : sans être le super admin, aucun chemin, fichier ni nom de base', async () => {
    const anon = await new Agent().raw('diag.php');
    expect(anon.status).toBe(200);
    for (const k of ['data_dir', 'api_dir', 'bases', 'script', 'docroot']) expect(anon.json).not.toHaveProperty(k);
    expect(anon.text).not.toContain('principal');
    expect((await mag.raw('diag.php')).json).not.toHaveProperty('bases');
    expect((await boss.raw('diag.php')).json).toHaveProperty('bases');
  });

  it('connexion Google / Microsoft / Apple : le code n’est jamais envoyé à un autre site', async () => {
    const go = (app: string) => new Agent().raw(`oauth.php?action=authorize&provider=google&app=${encodeURIComponent(app)}`);
    expect((await go(root)).status).toBe(302);
    for (const app of ['https://attaquant.example', `${root}.attaquant.example`, `${root}@attaquant.example`, `${root}/chemin`, '*', 'javascript:alert(1)'])
      expect((await go(app)).status).toBe(400);
    // un code inventé ne donne rien
    expect((await new Agent().raw('oauth.php?action=login&code=' + 'a'.repeat(32), { method: 'POST' })).status).toBe(401);
  });

  it('jetons MCP : réservés aux administrateurs, jamais lisibles par un magasinier', async () => {
    expect((await mag.req('mcp.php', 'tokens', undefined, '&ws=principal')).status).toBe(403);
    expect((await mag.req('mcp.php', 'create', { ws: 'principal', label: 'x', write: true }, '&ws=principal')).status).toBe(403);
    expect((await new Agent().raw('mcp.php', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fem_' + '0'.repeat(48) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).status).toBe(401);
  });

  it('base supprimée : ses anciennes sessions ne lisent plus rien', async () => {
    expect((await boss.auth('delete_base', { ws: 'pirate', confirm: 'pirate' })).status).toBe(200);
    expect([401, 410]).toContain((await pirate.sync('pull', undefined, '&ws=pirate&since=0')).status);
    expect((await pirate.sync('pull', undefined, '&ws=principal&since=0')).status).toBe(401);
  });
});
