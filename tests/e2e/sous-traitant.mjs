// Sous-traitant connecté au serveur : il arrive sur « Mes jobs » et ne voit que ses jobs
// (lieu, parking, horaires, matériel, notes publiques, collègues) ; jamais de prix ni d'info privée.
// Usage : npm run build && node tests/e2e/sous-traitant.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire('/usr/lib/node_modules/');
const { chromium } = require('playwright');

const tmp = mkdtempSync(join(tmpdir(), 'fab-sous-traitant-'));
const site = join(tmp, 'site', 'fabevent');
mkdirSync(join(site, 'api'), { recursive: true });
cpSync('dist', site, { recursive: true });
for (const f of readdirSync('server').filter((x) => x.endsWith('.php'))) cpSync(join('server', f), join(site, 'api', f));
mkdirSync(join(tmp, 'data'));
writeFileSync(join(tmp, 'config.php'), "<?php return ['super_admin' => ['email' => 'chef@exemple.org', 'password' => 'mot-de-passe-serveur', 'name' => 'Chef']];");
const PORT = 5700 + Math.floor(Math.random() * 300);
const php = spawn('php', ['-S', `127.0.0.1:${PORT}`, '-t', join(tmp, 'site')], { env: { ...process.env, FABEVENT_DATA: join(tmp, 'data'), FABEVENT_CONFIG: join(tmp, 'config.php') }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const B = `http://127.0.0.1:${PORT}/fabevent/`;

// données posées par l'administrateur (API)
const jar = new Map();
const api = async (script, action, body, params = '') => {
  const r = await fetch(`${B}api/${script}?action=${action}${params}`, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: { 'Content-Type': 'application/json', Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
  for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (v && !/Max-Age=0/i.test(c)) jar.set(k, v); }
  return r.json().catch(() => ({}));
};
const now = new Date(Date.now() - 60000).toISOString();
const soon = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
const rec = (t, d) => ({ t, id: d.id, d: { createdAt: now, updatedAt: now, ...d }, u: now });
await api('auth.php', 'login', { email: 'chef@exemple.org', password: 'mot-de-passe-serveur' });
await api('auth.php', 'admin_create', { ws: 'principal', name: 'Principal', email: 'chef@exemple.org', userName: 'Chef' });
await api('auth.php', 'login', { ws: 'principal', email: 'chef@exemple.org', password: 'mot-de-passe-serveur' });
const salt = 'sel-tom';
await api('sync.php', 'push', { ws: 'principal', changes: [
  rec('users', { id: 'u-tom', name: 'Tom', email: 'tom@exemple.org', role: 'subcontractor', active: true, personId: 'pe-tom', salt, passHash: createHash('sha256').update(`${salt}:motdepasse-tom`).digest('hex') }),
  rec('people', { id: 'pe-tom', name: 'Tom', dailyRate: 400, costRate: 300, external: true }),
  rec('people', { id: 'pe-ann', name: 'Ann', phone: '0471 00 00 00', dailyRate: 500, external: false }),
  rec('contacts', { id: 'c-client', type: 'client', company: 'Client secret SA' }),
  rec('contacts', { id: 'c-lieu', type: 'lieu', company: 'Salle des fêtes', address: 'Rue du Parc 3', postalCode: '4000', city: 'Liège', venueInfo: { access: 'Parking derrière la salle, entrée rue du Parc' } }),
  rec('projects', { id: 'p-job', number: 'P-2026-001', name: 'Gala des entreprises', clientId: 'c-client', venueId: 'c-lieu', status: 'confirme', start: soon, end: soon, discount: 0, notes: 'Tenue noire obligatoire', privateNotes: 'Budget max 8000', noteList: [{ id: 'n1', title: 'Accès', text: 'Badge à l’accueil', on: ['feuille_route'] }] }),
  rec('subprojects', { id: 's-job', projectId: 'p-job', name: 'Grande salle', status: 'confirme', start: soon + 'T08:00', end: soon + 'T23:00', order: 0, periods: [{ id: 'pe1', name: 'Montage', kind: 'montage', start: soon + 'T08:00', end: soon + 'T12:00' }] }),
  rec('crew', { id: 'cr-tom', projectId: 'p-job', subprojectId: 's-job', personId: 'pe-tom', function: 'Technicien son', start: soon + 'T08:00', end: soon + 'T23:00', rate: 450, cost: 300, billable: true, final: true }),
  rec('crew', { id: 'cr-ann', projectId: 'p-job', subprojectId: 's-job', personId: 'pe-ann', function: 'Lumière', start: soon + 'T08:00', end: soon + 'T23:00', rate: 500, billable: true, final: true }),
  rec('equipment', { id: 'e1', name: 'Enceinte X12', dailyPrice: 80 }),
  rec('lines', { id: 'l1', projectId: 'p-job', subprojectId: 's-job', equipmentId: 'e1', name: 'Enceinte X12', qty: 4, unitPrice: 80, discount: 0, order: 0 }),
] }, '&ws=principal');

const browser = await chromium.launch();
let ok = 0, ko = 0;
const check = (cond, msg) => { if (cond) { ok++; console.log('  ✓', msg); } else { ko++; console.log('  ✗', msg); } };
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1200, height: 900 } });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('fab.sync.url')) localStorage.setItem('fab.sync.url', 'api/sync.php'); } catch {} });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(B); await p.waitForSelector('form.login-card');
  await p.fill('input[type=email]', 'tom@exemple.org'); await p.fill('input[type=password]', 'motdepasse-tom'); await p.click('button[type=submit]');
  await p.waitForSelector('.job', { timeout: 20000 });
  check(p.url().includes('#/mes-jobs'), 'le sous-traitant arrive sur « Mes jobs »');
  const nav = (await p.locator('.sidebar nav').innerText()).split('\n').map((x) => x.trim()).filter(Boolean);
  check(nav.join('|') === 'Mes jobs|Mon planning', `menu réduit à ses jobs et son planning (${nav.join(', ')})`);
  const txt = await p.locator('main').innerText();
  for (const [s, what] of [['Gala des entreprises', 'nom du job'], ['Technicien son', 'son poste'], ['Montage', 'créneau'], ['Rue du Parc 3', 'adresse'], ['Itinéraire', 'lien d’itinéraire'], ['Parking derrière la salle', 'parking / accès'], ['Tenue noire obligatoire', 'note publique'], ['Badge à l’accueil', 'note de la feuille de route'], ['Enceinte X12', 'matériel'], ['Ann', 'collègue']])
    check(txt.includes(s), `voit : ${what}`);
  for (const [s, what] of [['€', 'prix'], ['Budget max', 'note privée'], ['Client secret', 'client'], ['450', 'tarif'], ['80', 'prix du matériel']])
    check(!txt.includes(s), `ne voit pas : ${what}`);
  check(await p.locator('.topbar .bell-btn').count() === 0, 'pas de notifications du bureau ni de recherche globale');
  await p.goto(B + '#/projets/p-job'); await p.waitForTimeout(1500);
  check(p.url().includes('#/mes-jobs'), 'la fiche projet du bureau lui est fermée (renvoyé vers ses jobs)');
  check(await p.locator('.open-tabs').count() === 0, 'pas d’onglets de fiches ouvertes');
  const stored = await p.evaluate(async () => {
    const d = await new Promise((r) => { const q = indexedDB.open('fabevent_' + (localStorage.getItem('fabevent.workspace') || 'principal')); q.onsuccess = () => r(q.result); });
    const all = (t) => new Promise((r) => { const q = d.transaction(t).objectStore(t).getAll(); q.onsuccess = () => r(q.result); });
    return JSON.stringify({ p: await all('projects'), c: await all('crew'), l: await all('lines'), k: await all('contacts'), pe: await all('people') });
  });
  check(!/Budget max|Client secret|"rate":4|"dailyRate"|"unitPrice":80/.test(stored), 'rien de privé ni aucun prix dans la copie de son appareil');
  check(!errors.length, 'aucune erreur JavaScript' + (errors.length ? ' : ' + errors[0] : ''));
  await p.screenshot({ path: join(tmp, 'mes-jobs.png'), fullPage: true });
  console.log('  capture :', join(tmp, 'mes-jobs.png'));
} catch (e) { ko++; console.log('  ✗', e.message.split('\n')[0]); }
await browser.close(); php.kill();
console.log(`\n${ok}/${ok + ko} vérifications réussies`);
process.exit(ko ? 1 : 0);
