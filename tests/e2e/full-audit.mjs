/*
 * Audit complet de l'affichage, sur téléphone (iPhone 13, 390 px) et sur ordinateur (1400 × 950) :
 * chaque route, chaque fiche (première fiche de chaque liste), chaque onglet de projet et des pages à onglets,
 * et chaque fenêtre (modale) qu'ouvre un bouton de ces pages.
 * Signale : la page qui défile de côté, les éléments qui sortent de l'écran (hors tableaux défilants), le texte coupé
 * sans « … », les erreurs JavaScript ; sur téléphone, les boutons / champs trop petits pour le doigt.
 * Les confirmations sont refusées : aucun bouton n'efface quoi que ce soit ; les boutons « supprimer », « déconnexion »… ne sont pas cliqués.
 * Usage : npm run build && node tests/e2e/full-audit.mjs [--strict] [--mobile|--desktop]
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const PORT = Number(process.env.E2E_PORT) || 5300 + Math.floor(Math.random() * 400);
const U = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));
const browser = await chromium.launch();

const routes = ['', 'notifications', 'taches', 'bons-de-commande', 'emails', 'projets', 'planning', 'materiel', 'entrepot', 'penuries', 'souslocations', 'transferts',
  'maintenance', 'contacts', 'lieux', 'equipe', 'attribution', 'vehicules', 'comptabilite', 'rapports', 'modeles', 'modeles?onglet=mails', 'parametres', 'parametres?rubrique=materiel', 'parametres?rubrique=facturation', 'parametres?rubrique=avance', 'parametres?rubrique=donnees', 'parametres?rubrique=imports', 'parametres?rubrique=bases', 'parametres?rubrique=ia',
  'etiquettes', 'inventaire', 'checklists', 'plans', 'proprietaires'];
/** fiches : table IndexedDB → route */
const details = [['projects', 'projets'], ['equipment', 'materiel'], ['contacts', 'lieux'], ['subrentals', 'souslocations'], ['projects', 'entrepot'], ['checklists', 'checklists'], ['docs', 'documents']];
const SKIP = /supprim|effacer|vider|déconnex|se déconnecter|réinitialis|oublier|quitter|retirer|annuler la|archiver|désactiver|^×$|^✕$|imprimer|télécharger|exporter|scanner|caméra|photo|envoyer$|^envoyer|mettre en ligne|synchronis|tout effacer|démo/i;

const only = process.argv.includes('--mobile') ? 'mobile' : process.argv.includes('--desktop') ? 'ordinateur' : '';
const viewports = [
  { name: 'mobile 390 px', ctx: { ...devices['iPhone 13'] }, tactile: true },
  { name: 'ordinateur 1400 px', ctx: { viewport: { width: 1400, height: 950 } }, tactile: false },
].filter((v) => !only || v.name.startsWith(only));

let totalProblems = 0, totalViews = 0;
for (const v of viewports.filter((x) => !process.env.AUDIT_VP || x.name.startsWith(process.env.AUDIT_VP))) {
  const ctx = await browser.newContext(v.ctx);
  const page = await ctx.newPage();
  let lastAction = '';
  page.on('crash', () => console.log(`  PAGE PLANTÉE après : ${lastAction}`));
  page.on('close', () => console.log(`  page fermée après : ${lastAction}`));
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::/.test(m.text())) errors.push(m.text()); });
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  await page.goto(U);
  await page.click('text=Essayer avec des données de démo');
  await page.waitForSelector('.demo-badge', { timeout: 20000 });
  await page.waitForTimeout(800);

  const audit = () => page.evaluate(({ tactile }) => {
    const W = window.innerWidth;
    const out = { pageOverflow: document.documentElement.scrollWidth - W, beyond: [], small: [], narrow: [], cut: [] };
    const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
    const inScroller = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1) return true; } return false; };
    const label = (el) => {
      const t = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.name || el.type || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').filter(Boolean).slice(0, 2).join('.') : ''} « ${t} »`;
    };
    const modal = document.querySelector('.modal-bg:last-of-type .modal, .fv-bg');
    const root = modal ? [modal] : [document.querySelector('header'), document.querySelector('nav'), document.querySelector('main')].filter(Boolean);
    for (const r0 of root) for (const el of r0.querySelectorAll('*')) {
      if (!vis(el)) continue;
      if (!modal && el.closest('.modal-bg, .fv-bg')) continue;
      if (el.closest('nav:not(.open) .side-nav, .sidebar:not(.open)') && tactile) continue;
      const tag = el.tagName.toLowerCase();
      const r = el.getBoundingClientRect();
      if (r.right > W + 1 && !inScroller(el) && !['svg', 'path', 'circle', 'option', 'g', 'text', 'line', 'rect'].includes(tag)) {
        if (!el.parentElement || el.parentElement.getBoundingClientRect().right <= W + 1) out.beyond.push(`${label(el)} → ${Math.round(r.right - W)} px`);
      }
      // texte coupé : contenu plus large que la boîte, débordement masqué, sans « … »
      const s = getComputedStyle(el);
      if (el.children.length === 0 && (el.textContent || '').trim() && s.overflowX === 'hidden' && s.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2 && !inScroller(el)) out.cut.push(label(el));
      if (!tactile) continue;
      const interactive = tag === 'button' || tag === 'select' || (tag === 'input' && !['checkbox', 'radio', 'hidden', 'file', 'color', 'range'].includes(el.type)) || tag === 'textarea';
      if (interactive && !inScroller(el)) {
        if (r.height < 32) out.small.push(`${label(el)} (${Math.round(r.width)}×${Math.round(r.height)})`);
        if ((tag === 'input' || tag === 'select') && r.width < 44) out.narrow.push(`${label(el)} (${Math.round(r.width)} px)`);
      }
    }
    return out;
  }, { tactile: v.tactile });

  const report = [];
  let views = 0, modals = 0;
  const print = (r) => {
    console.log(`\n### [${v.name}] ${r.name}${r.pageOverflow > 1 ? ` — LA PAGE DÉFILE DE CÔTÉ (+${r.pageOverflow} px)` : ''}`);
    for (const x of r.beyond.slice(0, 10)) console.log('  dépasse : ' + x);
    for (const x of r.cut.slice(0, 6)) console.log('  texte coupé : ' + x);
    for (const x of r.small.slice(0, 10)) console.log('  trop petit : ' + x);
    for (const x of r.narrow.slice(0, 6)) console.log('  trop étroit : ' + x);
    for (const x of r.err.slice(0, 5)) console.log('  ERREUR JS : ' + x.slice(0, 300));
  };
  const check = async (name) => {
    views++;
    await page.waitForTimeout(350);
    const a = await audit();
    const err = errors.splice(0);
    if (a.pageOverflow > 1 || a.beyond.length || a.small.length || a.narrow.length || a.cut.length || err.length) { report.push({ name, ...a, err }); print({ name, ...a, err }); }
  };
  const modalOpen = () => page.locator('.modal-bg, .fv-bg').count();
  const closeModals = async () => {
    for (let i = 0; i < 4 && (await modalOpen()); i++) {
      const f = page.locator('.modal-bg button[aria-label="Fermer"], .fv-bg button[aria-label="Fermer"]').last();
      if (await f.count()) await f.click({ timeout: 1500 }).catch(() => {}); else await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }
  };
  /** clique chaque bouton (sans risque) de la vue et audite la fenêtre qu'il ouvre */
  const crawlButtons = async (name, reopen) => { try { await crawl(name, reopen); } catch (e) { console.log(`  (exploration interrompue sur ${name} : ${e.message.split('\n')[0]})`); } };
  const crawl = async (name, reopen) => {
    const seen = new Set();
    for (let i = 0; i < 60; i++) {
      const btns = page.locator('main button:visible, header button:visible');
      const n = await btns.count();
      if (i >= n) break;
      const b = btns.nth(i);
      const txt = ((await b.getAttribute('aria-label').catch(() => '')) || (await b.innerText().catch(() => '')) || (await b.getAttribute('title').catch(() => '')) || '').trim().replace(/\s+/g, ' ').slice(0, 50);
      if (!txt || seen.has(txt) || SKIP.test(txt) || (await b.isDisabled().catch(() => true))) continue;
      seen.add(txt);
      const before = page.url();
      lastAction = `${name} › « ${txt} »`;
      await b.click({ timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(350);
      if (await modalOpen()) { modals++; await check(`${name} › fenêtre « ${txt} »`); await closeModals(); }
      if (page.url() !== before || (await modalOpen())) { await closeModals(); await reopen(); }
    }
  };
  const go = async (r) => { await page.goto(U + '#/' + r); await page.waitForTimeout(600); };

  // projet : chaque onglet, chaque bouton
  // autotest : un élément trop large doit être détecté
  await go('');
  await page.evaluate(() => { const x = document.createElement('div'); x.id = 'autotest-large'; x.style.width = '3000px'; x.textContent = 'x'; document.querySelector('main').appendChild(x); });
  const probe = await audit();
  await page.evaluate(() => document.getElementById('autotest-large')?.remove());
  if (!probe.beyond.some((b) => b.includes('3000') || b.includes('px'))) { console.log('AUTOTEST ÉCHOUÉ : le détecteur ne voit pas un élément trop large'); process.exit(2); }
  console.log('  autotest du détecteur : ok');
  // en premier, sur la démo intacte (l'exploration des boutons des autres pages modifie les données)
  await go('projets'); await page.click('main >> text=Festival des Lumières >> visible=true'); await page.waitForSelector('.project-tabs');
  const purl = page.url().split('#/')[1];
  const ptabs = await page.locator('.project-tabs button').allInnerTexts();
  for (const t of ptabs.map((x) => x.trim())) {
    const open = async () => { await go(purl); await page.locator('.project-tabs button').filter({ hasText: t }).first().click(); await page.waitForTimeout(400); };
    await open(); await check('projet › ' + t);
    await crawlButtons('projet › ' + t, open);
  }

  for (const r of routes) {
    console.log(`  … /${r}`);
    await go(r); await check('/' + r);
    // onglets internes de la page (boutons d'onglets)
    const tabs = page.locator('main .tabs button:visible, main [role=tab]:visible');
    const tn = r.startsWith('parametres') ? 0 : await tabs.count(); // rubriques des Paramètres : chacune est dans la liste
    const tabNames = [];
    for (let i = 0; i < tn; i++) tabNames.push((await tabs.nth(i).innerText()).trim());
    for (const t of tabNames.slice(1)) {
      await page.locator('main .tabs button:visible, main [role=tab]:visible').filter({ hasText: t }).first().click().catch(() => {});
      await check(`/${r} › onglet ${t}`);
      await crawlButtons(`/${r} › ${t}`, async () => { await go(r); await page.locator('main .tabs button:visible, main [role=tab]:visible').filter({ hasText: t }).first().click().catch(() => {}); await page.waitForTimeout(300); });
    }
    if (tabNames.length) await go(r);
    await crawlButtons('/' + r, () => go(r));
  }
  // fiches
  const ids = await page.evaluate(async (details) => {
    const name = (await indexedDB.databases()).map((d) => d.name).find((n) => n && n.startsWith('fabevent_'));
    const idb = await new Promise((res, rej) => { const q = indexedDB.open(name); q.onsuccess = () => res(q.result); q.onerror = rej; });
    const out = {};
    for (const [t] of details) {
      out[t] = await new Promise((res) => { const all = idb.transaction(t).objectStore(t).getAll(); all.onsuccess = () => res(all.result); });
    }
    return Object.fromEntries(Object.entries(out).map(([t, rows]) => [t, rows.filter((x) => !x.deletedAt).slice(0, 40).map((x) => ({ id: x.id, type: x.type, kind: x.kind, name: x.name }))]));
  }, details);
  const firstId = (table, route) => {
    const rows = ids[table] || [];
    if (route === 'lieux') return rows.find((x) => x.type === 'lieu')?.id;
    return rows[0]?.id;
  };
  for (const [table, route] of details) {
    const id = route === 'projets' ? undefined : firstId(table, route);
    if (route === 'projets') continue;
    if (!id) continue;
    await go(`${route}/${id}`); await check(`fiche /${route}/:id`);
    await crawlButtons(`fiche /${route}/:id`, () => go(`${route}/${id}`));
  }

  console.log(`\n${report.length} vue(s) avec des problèmes sur ${views} (dont ${modals} fenêtres ouvertes) — ${v.name}`);
  totalProblems += report.length; totalViews += views;
  await ctx.close();
}
console.log(`\nTotal : ${totalProblems} vue(s) avec des problèmes sur ${totalViews} vues auditées`);
await browser.close(); server.kill();
process.exit(process.argv.includes('--strict') && totalProblems ? 1 : 0);
