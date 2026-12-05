/*
 * Combinaisons qui peuvent provoquer des bugs ou des défauts d'affichage, au-delà de l'audit page par page :
 *  - base vide (aucune donnée) : chaque page, chaque rubrique des Paramètres, un projet vide et chacun de ses onglets ;
 *  - largeurs intermédiaires (tablette 768 px, petit portable 1024 px) et petit téléphone (320 px) ;
 *  - thème sombre, sur téléphone et sur ordinateur (dont le texte illisible : même couleur que son fond) ;
 *  - textes très longs (client, projet, article, lieu) dans les listes, les fiches et les documents ;
 *  - menus : chaque groupe et chaque entrée, sur ordinateur et dans le menu du téléphone (qui doit se refermer) ;
 *  - chaque page rechargée directement (lien partagé), page inconnue ;
 *  - rôles restreints (entrepôt, sous-traitant) : leurs pages, et les pages interdites redirigées ;
 *  - Paramètres : passer d'une rubrique à l'autre sans enregistrer garde les modifications ;
 *  - double clic sur les boutons « + … » : une seule fenêtre ; Échap la ferme ;
 *  - aller-retour avec le bouton Retour du navigateur.
 * Usage : npm run build && node tests/e2e/combinaisons.mjs
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const PORT = Number(process.env.E2E_PORT) || 5700 + Math.floor(Math.random() * 300);
const U = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));
const browser = await chromium.launch();

const ROUTES = ['', 'notifications', 'taches', 'bons-de-commande', 'emails', 'projets', 'planning', 'materiel', 'entrepot', 'penuries', 'souslocations', 'transferts',
  'maintenance', 'contacts', 'lieux', 'equipe', 'attribution', 'vehicules', 'comptabilite', 'rapports', 'modeles', 'modeles?onglet=mails', 'modeles?onglet=etiquettes',
  'parametres', 'parametres?rubrique=materiel', 'parametres?rubrique=facturation', 'parametres?rubrique=avance', 'parametres?rubrique=donnees',
  'parametres?rubrique=imports', 'parametres?rubrique=bases', 'parametres?rubrique=ia', 'etiquettes', 'inventaire', 'checklists', 'plans', 'proprietaires'];
const LONG = 'Association des organisateurs de festivals et événements culturels de la province de Liège et environs';

let pass = 0, fail = 0;
const problems = [];
/** E2E_SHARD="1/2" : un scénario sur deux (tests/e2e/tout.mjs les lance en parallèle) ; chaque scénario ouvre son propre navigateur */
const [SHARD, SHARDS] = (process.env.E2E_SHARD || '1/1').split('/').map(Number);
let stepNo = 0;
async function step(name, fn) {
  if (SHARDS > 1 && stepNo++ % SHARDS !== SHARD - 1) return;
  const t0 = Date.now();
  try { await fn(); console.log(`  ✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`); pass++; } catch (e) { console.log(`  ✗ ${name} — ${e.message.split('\n')[0]}`); fail++; }
}
function expect(c, m) { if (!c) throw new Error(m); }

/** nouveau navigateur (contexte) ; erreurs JavaScript relevées */
async function open(ctxOpts = {}, { demo = true } = {}) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|net::/.test(m.text())) errors.push(m.text()); });
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  await page.goto(U);
  await page.waitForSelector('.layout');
  if (demo) { await page.click('text=Essayer avec des données de démo'); await page.waitForSelector('.demo-badge', { timeout: 20000 }); await page.waitForTimeout(800); }
  const go = async (r) => { await page.goto(U + '#/' + r); await page.waitForTimeout(450); };
  return { ctx, page, errors, go };
}

/** défauts d'affichage de la vue (même règles que full-audit.mjs, plus le texte de la couleur de son fond) */
const audit = (page, tactile) => page.evaluate(({ tactile }) => {
  const W = window.innerWidth;
  const out = { pageOverflow: document.documentElement.scrollWidth - W, beyond: [], small: [], cut: [], invisible: [], notFound: !!document.querySelector('main')?.innerText.includes('Page introuvable') };
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  const inScroller = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && p.scrollWidth > p.clientWidth + 1) return true; } return false; };
  const label = (el) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? '.' + el.className.split(' ').filter(Boolean).slice(0, 2).join('.') : ''} « ${(el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 40)} »`;
  const bgOf = (el) => { for (let p = el; p; p = p.parentElement) { const c = getComputedStyle(p).backgroundColor; if (c && c !== 'transparent' && !/rgba\(.*, 0\)$/.test(c)) return c; } return 'rgb(255, 255, 255)'; };
  const modal = document.querySelector('.modal-bg:last-of-type .modal, .fv-bg');
  const roots = modal ? [modal] : [document.querySelector('.topbar'), document.querySelector('main')].filter(Boolean);
  for (const r0 of roots) for (const el of r0.querySelectorAll('*')) {
    if (!vis(el)) continue;
    if (!modal && el.closest('.modal-bg, .fv-bg')) continue;
    const tag = el.tagName.toLowerCase();
    const r = el.getBoundingClientRect();
    if (r.right > W + 1 && !inScroller(el) && !['svg', 'path', 'circle', 'option', 'g', 'text', 'line', 'rect'].includes(tag)) {
      if (!el.parentElement || el.parentElement.getBoundingClientRect().right <= W + 1) out.beyond.push(`${label(el)} → ${Math.round(r.right - W)} px`);
    }
    const s = getComputedStyle(el);
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (el.children.length === 0 && (el.textContent || '').trim() && s.overflowX === 'hidden' && s.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2 && !inScroller(el)) out.cut.push(label(el));
    if (own && !['option', 'script', 'style'].includes(tag) && s.color === bgOf(el)) out.invisible.push(label(el));
    if (tactile && (tag === 'button' || tag === 'select' || (tag === 'input' && !['checkbox', 'radio', 'hidden', 'file', 'color', 'range'].includes(el.type))) && !inScroller(el) && r.height < 32) out.small.push(`${label(el)} (${Math.round(r.width)}×${Math.round(r.height)})`);
  }
  return out;
}, { tactile });

/** audite la vue ouverte ; garde les défauts trouvés */
async function check(s, where, tactile = false) {
  await s.page.waitForTimeout(250);
  const a = await audit(s.page, tactile);
  const err = s.errors.splice(0);
  const issues = [
    ...(a.pageOverflow > 1 ? [`la page défile de côté (+${a.pageOverflow} px)`] : []),
    ...a.beyond.slice(0, 5).map((x) => 'dépasse : ' + x), ...a.cut.slice(0, 4).map((x) => 'texte coupé : ' + x),
    ...a.invisible.slice(0, 4).map((x) => 'texte illisible (couleur du fond) : ' + x), ...a.small.slice(0, 4).map((x) => 'trop petit : ' + x),
    ...(a.notFound ? ['« Page introuvable »'] : []), ...err.slice(0, 3).map((x) => 'ERREUR JS : ' + x.slice(0, 200)),
  ];
  if (issues.length) { problems.push(where); console.log(`\n    ### ${where}\n` + issues.map((x) => '      ' + x).join('\n')); }
  return issues;
}

/** chaque page (et pour un projet, chaque onglet) */
async function everyPage(s, label, tactile, { projectName } = {}) {
  for (const r of ROUTES) { await s.go(r); await check(s, `${label} /${r}`, tactile); }
  if (projectName) {
    await s.go('projets');
    await s.page.locator('main table.list tr', { hasText: projectName }).first().click();
    await s.page.waitForSelector('.project-tabs');
    const url = s.page.url();
    for (const t of (await s.page.locator('.project-tabs button').allInnerTexts()).map((x) => x.trim())) {
      await s.page.goto(url); await s.page.waitForTimeout(300);
      await s.page.locator('.project-tabs button').filter({ hasText: t }).first().click();
      await check(s, `${label} projet « ${projectName.slice(0, 20)} » › ${t}`, tactile);
    }
  }
}

const PHONE = { ...devices['iPhone 13'] };
const DESK = { viewport: { width: 1400, height: 950 } };

console.log('\n— base vide —');
for (const [name, opts, tactile] of [['téléphone', PHONE, true], ['ordinateur', DESK, false]]) {
  await step(`Base vide (${name}) : chaque page et un projet vide, sans erreur ni défaut`, async () => {
    const s = await open(opts, { demo: false });
    await s.go('projets');
    await s.page.click('text=+ Nouveau projet');
    await s.page.locator('.modal input').first().fill('Projet vide');
    await s.page.click('.modal button[type=submit]');
    await s.page.waitForSelector('.project-tabs');
    const before = problems.length;
    await everyPage(s, `[vide, ${name}]`, tactile, { projectName: 'Projet vide' });
    await s.ctx.close();
    expect(problems.length === before, `${problems.length - before} vue(s) avec des défauts`);
  });
}

console.log('\n— largeurs et thème —');
for (const [name, opts, tactile] of [
  ['petit téléphone 320 px', { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, true],
  ['tablette 768 px', { viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, true],
  ['portable 1024 px', { viewport: { width: 1024, height: 700 } }, false],
  ['téléphone, thème sombre', { ...PHONE, colorScheme: 'dark' }, true],
  ['ordinateur, thème sombre', { ...DESK, colorScheme: 'dark' }, false],
]) {
  await step(`Démo (${name}) : chaque page et chaque onglet de projet`, async () => {
    const s = await open(opts);
    const before = problems.length;
    await everyPage(s, `[${name}]`, tactile, { projectName: 'Festival des Lumières' });
    await s.ctx.close();
    expect(problems.length === before, `${problems.length - before} vue(s) avec des défauts`);
  });
}

console.log('\n— textes très longs —');
for (const [name, opts, tactile] of [['téléphone', PHONE, true], ['ordinateur', DESK, false]]) {
  await step(`Noms très longs (${name}) : listes, fiches, projet et devis`, async () => {
    const s = await open(opts);
    const p = s.page;
    await s.go('contacts');
    await p.click('text=+ Nouveau contact');
    await p.fill('.modal input >> nth=0', LONG);
    await p.click('.modal button[type=submit]');
    await p.waitForTimeout(300);
    await s.go('materiel');
    await p.click('text=+ Nouvel article');
    await p.fill('.modal input >> nth=0', 'Article ' + LONG);
    await p.click('.modal button[type=submit]');
    await p.waitForTimeout(300);
    await s.go('projets');
    await p.click('text=+ Nouveau projet');
    await p.locator('.modal input').first().fill('Projet ' + LONG);
    await p.locator('.modal input[aria-label="Rechercher un client"]').fill('Association des organisateurs');
    await p.locator('.modal .quick-add-list li[role=option]').first().click().catch(() => {});
    await p.click('.modal button[type=submit]');
    await p.waitForSelector('.project-tabs');
    const before = problems.length;
    for (const r of ['contacts', 'materiel', 'projets', 'planning', '']) { await s.go(r); await check(s, `[long, ${name}] /${r}`, tactile); }
    await s.go('contacts'); await p.locator('main table.list tr', { hasText: 'Association des organisateurs' }).first().click(); await p.waitForTimeout(400);
    await check(s, `[long, ${name}] fiche contact`, tactile);
    await s.go('materiel'); await p.locator('main table.list tr', { hasText: 'Article Association' }).first().click(); await p.waitForTimeout(400);
    await check(s, `[long, ${name}] fiche article`, tactile);
    await s.go('projets'); await p.locator('main table.list tr', { hasText: 'Projet Association' }).first().click(); await p.waitForSelector('.project-tabs');
    for (const t of (await p.locator('.project-tabs button').allInnerTexts()).map((x) => x.trim())) {
      await p.locator('.project-tabs button').filter({ hasText: t }).first().click();
      await check(s, `[long, ${name}] projet › ${t}`, tactile);
    }
    await s.ctx.close();
    expect(problems.length === before, `${problems.length - before} vue(s) avec des défauts`);
  });
}

/** déplie chaque groupe du menu (par position : le texte d'un groupe contient parfois un compteur) */
async function openGroups(p) {
  const btns = p.locator('.sidebar .nav-group-btn');
  for (let i = 0; i < await btns.count(); i++) {
    const b = btns.nth(i);
    if (!(await b.isDisabled()) && (await b.getAttribute('aria-expanded')) !== 'true') await b.click();
  }
}

console.log('\n— menus, rechargements, navigation —');
await step('Ordinateur : chaque groupe du menu se déplie, chaque entrée ouvre sa page', async () => {
  const s = await open(DESK);
  const p = s.page;
  const before = problems.length;
  await openGroups(p);
  const links = await p.locator('.sidebar nav a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  expect(links.length >= 20, `toutes les entrées visibles (${links.length})`);
  for (const h of links) {
    await p.locator(`.sidebar nav a[href="${h}"]`).first().click();
    await p.waitForTimeout(350);
    expect(p.url().endsWith(h), `lien ${h} suivi`);
    await check(s, `[menu ordinateur] ${h}`);
  }
  await s.ctx.close();
  expect(problems.length === before, `${problems.length - before} vue(s) avec des défauts`);
});

await step('Téléphone : le menu s’ouvre, chaque entrée ouvre sa page et le menu se referme', async () => {
  const s = await open(PHONE);
  const p = s.page;
  await p.click('.tb-menu');
  await p.waitForSelector('.sidebar.open');
  await openGroups(p);
  const links = await p.locator('.sidebar nav a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  // fond sombre à droite du menu (au centre, c'est le menu qui est dessus)
  await p.click('.side-backdrop', { position: { x: (p.viewportSize()?.width || 390) - 10, y: 300 } });
  const before = problems.length;
  for (const h of links) {
    await p.click('.tb-menu');
    await p.waitForSelector('.sidebar.open');
    const a = p.locator(`.sidebar nav a[href="${h}"]`).first();
    if (!(await a.isVisible())) { // groupe replié depuis : on le déplie
      await p.locator('.sidebar .nav-group', { has: p.locator(`a[href="${h}"]`) }).locator('.nav-group-btn').click().catch(() => {});
    }
    if (!(await a.isVisible())) {
      await openGroups(p);
    }
    await a.click();
    await p.waitForTimeout(400);
    expect(await p.locator('.sidebar.open').count() === 0, `menu refermé après ${h}`);
    await check(s, `[menu téléphone] ${h}`, true);
  }
  await s.ctx.close();
  expect(problems.length === before, `${problems.length - before} vue(s) avec des défauts`);
});

await step('Chaque page rechargée directement (lien partagé) ; page inconnue signalée', async () => {
  const s = await open(DESK);
  const p = s.page;
  const before = problems.length;
  for (const r of ROUTES) {
    await p.goto(U + '#/' + r); await p.reload(); await p.waitForSelector('.layout'); await p.waitForTimeout(500);
    expect(await p.locator('.demo-badge').count() === 1, `/${r} : reste dans la base de démo`);
    await check(s, `[rechargée] /${r}`);
  }
  // fiches rechargées
  await s.go('projets'); await p.locator('main table.list tr.click').first().click(); await p.waitForSelector('.project-tabs');
  await p.reload(); await p.waitForSelector('.project-tabs', { timeout: 10000 });
  await check(s, '[rechargée] fiche projet');
  await s.go('materiel'); await p.locator('main table.list tr.click').first().click(); await p.waitForTimeout(400);
  await p.reload(); await p.waitForTimeout(800);
  await check(s, '[rechargée] fiche article');
  await p.goto(U + '#/nimporte-quoi'); await p.waitForTimeout(400);
  expect((await p.locator('main').innerText()).includes('Page introuvable'), 'page inconnue : « Page introuvable »');
  await p.goto(U + '#/projets/inexistant'); await p.waitForTimeout(600);
  s.errors.splice(0).forEach((e) => { throw new Error('erreur sur un projet inexistant : ' + e); });
  expect((await p.locator('main').innerText()).trim().length > 0, 'projet inexistant : la page ne reste pas blanche');
  await s.ctx.close();
  expect(problems.length === before, `${problems.length - before} vue(s) avec des défauts`);
});

await step('Bouton Retour du navigateur : projet › onglet › page › retour, sans erreur', async () => {
  const s = await open(DESK);
  const p = s.page;
  await s.go('projets'); await p.locator('main table.list tr.click').first().click(); await p.waitForSelector('.project-tabs');
  for (const t of ['Matériel', 'Équipe', 'Finances']) await p.locator('.project-tabs button').filter({ hasText: t }).first().click().catch(() => {});
  await s.go('materiel'); await s.go('parametres?rubrique=facturation');
  for (let i = 0; i < 4; i++) { await p.goBack(); await p.waitForTimeout(350); }
  for (let i = 0; i < 4; i++) { await p.goForward(); await p.waitForTimeout(350); }
  expect(s.errors.length === 0, 'erreurs : ' + s.errors.join(' | '));
  await s.ctx.close();
});

console.log('\n— fenêtres —');
await step('Double clic sur chaque bouton « + … » : une seule fenêtre, Échap la ferme', async () => {
  const s = await open(DESK);
  const p = s.page;
  const bad = [];
  for (const r of ROUTES) {
    await s.go(r);
    const texts = [...new Set((await p.locator('main button:visible').allInnerTexts()).map((x) => x.trim()).filter((x) => /^\+/.test(x)))];
    for (const t of texts) {
      await s.go(r);
      const b = p.locator('main button:visible', { hasText: t }).first();
      if (!(await b.count()) || (await b.isDisabled())) continue;
      await b.dblclick({ timeout: 2000 }).catch(() => {});
      await p.waitForTimeout(300);
      const n = await p.locator('.modal-bg').count();
      if (n > 1) bad.push(`/${r} « ${t} » : ${n} fenêtres`);
      if (n) {
        await p.keyboard.press('Escape'); await p.waitForTimeout(250);
        if (await p.locator('.modal-bg').count()) bad.push(`/${r} « ${t} » : Échap ne ferme pas la fenêtre`);
        await p.locator('.modal-bg button[aria-label="Fermer"]').last().click({ timeout: 1000 }).catch(() => {});
      }
    }
  }
  const err = s.errors.splice(0);
  await s.ctx.close();
  expect(!bad.length && !err.length, [...bad, ...err.map((e) => 'ERREUR JS : ' + e)].join(' | '));
});

console.log('\n— Paramètres —');
await step('Paramètres : changer de rubrique sans enregistrer garde les modifications, un seul Enregistrer', async () => {
  const s = await open(DESK);
  const p = s.page;
  await s.go('parametres');
  const name = p.locator('.field', { hasText: 'Nom' }).first().locator('input');
  await name.fill('Société modifiée');
  await p.click('.set-tabs button:text-is("Facturation")');
  const vat = p.locator('.field', { hasText: 'Délai de paiement des factures' }).locator('input');
  await vat.fill('45');
  await p.click('.set-tabs button:text-is("Synchro et sauvegardes")');
  await p.click('.set-tabs button:text-is("Ma société")');
  expect(await name.inputValue() === 'Société modifiée', 'nom gardé en changeant de rubrique');
  await p.click('.set-tabs button:text-is("Réglages avancés")');
  await p.click('main form button[type=submit]');
  await p.waitForTimeout(500);
  await p.reload(); await p.waitForTimeout(800);
  await s.go('parametres');
  expect(await p.locator('.field', { hasText: 'Nom' }).first().locator('input').inputValue() === 'Société modifiée', 'nom enregistré');
  await s.go('parametres?rubrique=facturation');
  expect(await p.locator('.field', { hasText: 'Délai de paiement des factures' }).locator('input').inputValue() === '45', 'délai enregistré');
  // le lien des notifications ouvre directement le bon bloc
  await s.go('parametres?onglet=notifications');
  expect(await p.locator('.set-tabs button.on').innerText() === 'Réglages avancés' && await p.locator('#set-notifications[open]').count() === 1, 'lien « Réglages » des notifications');
  await s.go('import');
  expect(p.url().includes('rubrique=imports') && await p.locator('.csv-import').count() === 1 && await p.locator('.rentman-import, .card:has(h2:text-is("Importer depuis Rentman"))').count() >= 1, 'ancienne page Import : les deux imports Rentman');
  expect(s.errors.length === 0, 'erreurs : ' + s.errors.join(' | '));
  await s.ctx.close();
});

console.log('\n— rôles —');
await step('Rôles entrepôt et sous-traitant : leurs pages sans défaut (téléphone et ordinateur), les autres redirigées', async () => {
  const before = problems.length;
  for (const [name, opts, tactile] of [['téléphone', PHONE, true], ['ordinateur', DESK, false]]) {
    const s = await open(opts);
    const p = s.page;
    const addUser = async (n, email, pw, role, person) => {
      await s.go('parametres?rubrique=bases');
      await p.locator('input[aria-label="Nom du nouvel utilisateur"]').fill(n);
      await p.locator('input[aria-label="Email du nouvel utilisateur"]').fill(email);
      await p.locator('input[aria-label="Mot de passe du nouvel utilisateur"]').fill(pw);
      await p.locator('select[aria-label="Rôle du nouvel utilisateur"]').selectOption(role);
      if (person) await p.locator('select[aria-label="Personne liée (sous-traitant)"]').selectOption({ label: person });
      await p.click('button:text-is("+ Ajouter")');
      await p.waitForTimeout(400);
    };
    const login = async (email, pw) => {
      await p.goto(U); await p.waitForSelector('.login-card');
      await p.locator('input[aria-label="Email"]').fill(email);
      await p.locator('input[aria-label="Mot de passe"]').fill(pw);
      await p.click('button:text-is("Se connecter")');
      await p.waitForSelector('.layout'); await p.waitForTimeout(500);
    };
    const logout = async () => { await p.evaluate(() => document.querySelector('.acct-btn')?.click()); await p.waitForTimeout(150); await p.evaluate(() => document.querySelector('.acct-out')?.click()); await p.waitForTimeout(800); };
    await addUser('Admin', 'admin@exemple.be', 'secret1', 'admin');
    await p.reload(); await login('admin@exemple.be', 'secret1');
    await addUser('Magasin', 'mag@exemple.be', 'secret2', 'warehouse');
    await addUser('Sam', 'sam@exemple.be', 'secret3', 'subcontractor', 'Sam Moreau (démo)');
    for (const [email, pw, home] of [['mag@exemple.be', 'secret2', 'entrepot'], ['sam@exemple.be', 'secret3', 'mes-jobs']]) {
      await logout(); await login(email, pw);
      const hrefs = await p.locator('.sidebar nav a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
      for (const h of hrefs) { await p.goto(U + h); await p.waitForTimeout(450); await check(s, `[${email.split('@')[0]}, ${name}] ${h}`, tactile); }
      for (const r of ['projets', 'comptabilite', 'parametres']) {
        await s.go(r); await p.waitForTimeout(300);
        expect(p.url().includes('/' + home), `${email.split('@')[0]} : /${r} redirigé vers /${home}`);
      }
    }
    await s.ctx.close();
  }
  expect(problems.length === before, `${problems.length - before} vue(s) avec des défauts`);
});

console.log(`\n${pass}/${pass + fail} scénarios de combinaisons réussis${problems.length ? ` — ${problems.length} vue(s) avec des défauts` : ''}`);
await browser.close();
server.kill();
process.exit(fail ? 1 : 0);
