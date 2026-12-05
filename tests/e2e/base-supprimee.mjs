// Base supprimée du serveur alors qu'un navigateur l'avait ouverte, sans aucune autre base :
// jamais de chargement sans fin ni de rechargement en boucle ; le super admin (fabevent-config.php) arrive sur son accueil.
// Usage : npm run build && node tests/e2e/base-supprimee.mjs
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire('/usr/lib/node_modules/');
const { chromium } = require('playwright');

const tmp = mkdtempSync(join(tmpdir(), 'fab-supprimee-'));
const site = join(tmp, 'site', 'fabevent');
mkdirSync(join(site, 'api'), { recursive: true });
cpSync('dist', site, { recursive: true });
for (const f of ['_fabevent.php', 'auth.php', 'sync.php', 'mail.php', 'public.php']) cpSync(join('server', f), join(site, 'api', f));
mkdirSync(join(tmp, 'data'));
writeFileSync(join(tmp, 'config.php'), "<?php return ['super_admin' => ['email' => 'chef@exemple.org', 'password' => 'mot-de-passe-serveur', 'name' => 'Chef']];");
const PORT = Number(process.env.E2E_PORT) || 5400 + Math.floor(Math.random() * 300);
const php = spawn('php', ['-S', `127.0.0.1:${PORT}`, '-t', join(tmp, 'site')], { env: { ...process.env, FABEVENT_DATA: join(tmp, 'data'), FABEVENT_CONFIG: join(tmp, 'config.php') }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const B = `http://127.0.0.1:${PORT}/fabevent/`;

const browser = await chromium.launch();
let ok = 0, ko = 0;
const check = (cond, msg) => { if (cond) { ok++; console.log('  ✓', msg); } else { ko++; console.log('  ✗', msg); } };
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  await ctx.addInitScript(() => { try { if (!localStorage.getItem('fab.sync.url')) localStorage.setItem('fab.sync.url', 'api/sync.php'); } catch {} });
  const p = await ctx.newPage();
  let loads = 0; p.on('load', () => loads++);
  const etat = () => p.evaluate(() => document.querySelector('.account-home') ? 'accueil' : document.querySelector('form.login-card') ? 'connexion' : document.querySelector('button.side-user') ? 'application' : document.querySelector('.boot') ? 'chargement' : 'autre');
  const api = (action, body) => p.evaluate(async ([a, b]) => (await fetch('api/auth.php?action=' + a, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).status, [action, body]);

  await p.goto(B); await p.waitForSelector('form.login-card');
  await p.fill('input[type=email]', 'chef@exemple.org'); await p.fill('input[type=password]', 'mot-de-passe-serveur'); await p.click('button[type=submit]');
  await p.waitForSelector('.account-home', { timeout: 10000 });
  check(true, 'super admin de fabevent-config.php : connexion sans aucune base, accueil du compte');
  await p.reload(); await p.waitForTimeout(4000);
  check(await etat() === 'accueil', 'rechargé sans base : accueil du compte (pas de chargement sans fin)');
  check(await api('admin_create', { ws: 'principal', name: 'Principal', email: 'chef@exemple.org', userName: 'Chef' }) === 200, 'base créée depuis l’accueil');
  await p.reload(); await p.waitForSelector('button.side-user', { timeout: 15000 }); await p.waitForTimeout(1500);
  check(await etat() === 'application', 'la base s’ouvre');
  check(await api('delete_base', { ws: 'principal', confirm: 'principal' }) === 200, 'base supprimée (autre appareil)');
  loads = 0; await p.reload(); await p.waitForTimeout(8000);
  check(await etat() === 'accueil', 'après la suppression : accueil du compte, pas de chargement sans fin (' + await etat() + ')');
  check(loads <= 3, `pas de rechargement en boucle (${loads} chargements en 8 s)`);
  const fresh = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  let fl = 0; fresh.on('load', () => fl++);
  await fresh.addInitScript(() => { try { localStorage.setItem('fab.sync.url', 'api/sync.php'); } catch {} });
  await fresh.goto(B); await fresh.waitForTimeout(6000);
  check(await fresh.locator('form.login-card').count() === 1 && fl === 1, 'navigateur neuf : écran de connexion, un seul chargement');
} catch (e) { ko++; console.log('  ✗', e.message.split('\n')[0]); }
await browser.close(); php.kill();
console.log(`\n${ok}/${ok + ko} vérifications réussies`);
process.exit(ko ? 1 : 0);
