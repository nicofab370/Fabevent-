/*
 * Injection de script dans l'application (XSS) : un utilisateur malveillant (ou une donnée importée, ou
 * reçue par la synchronisation) place du code dans chaque champ texte de chaque fiche (contacts, projets,
 * matériel, documents, équipe, lieux, réglages, gabarits de documents et d'étiquettes…). On ouvre ensuite
 * chaque page, la fiche de chaque type, chaque document, et on vérifie qu'aucun de ces codes ne s'exécute.
 * Usage : npm run build && node tests/e2e/xss.mjs
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PORT = Number(process.env.E2E_PORT) || 6100 + Math.floor(Math.random() * 300);
const U = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));
const browser = await chromium.launch();

const ROUTES = ['', 'notifications', 'taches', 'bons-de-commande', 'emails', 'projets', 'planning', 'materiel', 'entrepot', 'penuries', 'souslocations', 'transferts',
  'maintenance', 'contacts', 'lieux', 'equipe', 'attribution', 'vehicules', 'comptabilite', 'rapports', 'modeles', 'modeles?onglet=mails', 'modeles?onglet=etiquettes',
  'parametres', 'parametres?rubrique=materiel', 'parametres?rubrique=facturation', 'parametres?rubrique=avance', 'parametres?rubrique=donnees',
  'parametres?rubrique=imports', 'parametres?rubrique=bases', 'etiquettes', 'inventaire', 'checklists', 'plans', 'proprietaires'];

let pass = 0, fail = 0;
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); pass++; } catch (e) { console.log(`  ✗ ${name} — ${e.message.split('\n')[0]}`); fail++; }
}
function expect(c, m) { if (!c) throw new Error(m); }

const ctx = await browser.newContext();
const page = await ctx.newPage();
// toute exécution d'un code injecté est relevée (avec l'endroit où on se trouvait)
const hits = [];
let where = 'démarrage';
await page.exposeFunction('__xssHit', (tag) => { hits.push(`${tag} sur ${where}`); });
await ctx.addInitScript(() => { window.__xss = (tag) => window.__xssHit?.(String(tag)); });
page.on('dialog', (d) => { hits.push(`fenêtre « ${d.message()} » sur ${where}`); d.dismiss().catch(() => {}); });
// une fenêtre d'impression ouverte par l'appli : elle est surveillée aussi
ctx.on('page', (p) => { p.on('dialog', (d) => { hits.push(`fenêtre « ${d.message()} » (fenêtre imprimée) sur ${where}`); d.dismiss().catch(() => {}); }); });
// une ressource externe chargée à cause d'un champ (fuite de données) : relevée aussi
await ctx.route('http://attaquant.invalid/**', (r) => { hits.push(`requête vers attaquant.invalid (${r.request().url().slice(0, 60)}) sur ${where}`); r.abort(); });

await page.goto(U);
await page.waitForSelector('.layout');
await page.click('text=Essayer avec des données de démo');
await page.waitForSelector('.demo-badge', { timeout: 20000 });
await page.waitForTimeout(1200);

/** les pièges : balises, attributs, liens, CSS, gabarits, chacun marqué pour savoir lequel a fonctionné */
const PAYLOADS = (k) => [
  `<img src=x onerror="__xss('img-${k}')">`,
  `"><svg/onload=__xss('svg-${k}')>`,
  `'><script>__xss('script-${k}')</script>`,
  `javascript:__xss('lien-${k}')`,
  `{{bloc.entete}}<iframe srcdoc="<script>parent.__xss('srcdoc-${k}')</script>">`,
  `</style><img src=x onerror=__xss('style-${k}')>`,
  `<a href="java&#9;script:__xss('a-${k}')">lien</a><img src="http://attaquant.invalid/${k}.png">`,
];

await step('chaque champ texte de chaque fiche reçoit du code (base IndexedDB modifiée directement)', async () => {
  const n = await page.evaluate(async (PAY) => {
    const make = new Function('k', `return (${PAY})(k)`);
    const dbName = 'fabevent_' + (localStorage.getItem('fabevent.workspace') || 'principal');
    const db = await new Promise((r, j) => { const q = indexedDB.open(dbName); q.onsuccess = () => r(q.result); q.onerror = j; });
    // identifiants, dates, liens entre fiches, nombres : laissés tels quels (sinon l'appli ne retrouve plus rien)
    const KEEP = /(^id$|Id$|Ids$|^u$|At$|^date|^start|^end|^due|^from|^to$|^type$|^status|^role$|^kind$|^code$|^unit|^currency|^lang|^layout$|^theme$|^font|^color|^symbol|^sheet|^device|^align|^vAlign|^salt$|^passHash$|^totp|^email$|^iban$|^bic$|^vat|^version$|^qrPayload|^publicToken|^token$|^workspace|^number$|^calendarToken)/;
    let count = 0, idx = 0;
    const poison = (v, key, depth) => {
      if (depth > 6) return v;
      if (typeof v === 'string') {
        if (!v || KEEP.test(key) || /^\d{4}-\d\d-\d\d/.test(v) || /^data:/.test(v)) return v;
        count++; const ps = make(key + '-' + idx); const p = ps[idx++ % ps.length];
        return p + ' ' + v;
      }
      if (Array.isArray(v)) return v.map((x) => poison(x, key, depth + 1));
      if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = poison(x, k, depth + 1); return o; }
      return v;
    };
    for (const name of [...db.objectStoreNames]) {
      if (['outbox', 'meta', 'syncMeta', 'files', 'users'].includes(name)) continue;
      const rows = await new Promise((r) => { const q = db.transaction(name, 'readonly').objectStore(name).getAll(); q.onsuccess = () => r(q.result); q.onerror = () => r([]); });
      if (!rows.length) continue;
      const tx = db.transaction(name, 'readwrite');
      for (const row of rows.slice(0, 40)) { try { tx.objectStore(name).put(poison(row, '', 0)); } catch { /* clé non modifiable */ } }
      await new Promise((r) => { tx.oncomplete = r; tx.onerror = r; tx.onabort = r; });
    }
    // gabarit HTML des documents (réglages et chaque document) : pièges qui contournent un filtre naïf
    const evilHtml = { header: '<div onmouseover="__xss(\'h\')">{{societe.nom}}</div><svg><animate onbegin="__xss(\'anim\')" attributeName="x" dur="1s"/></svg>', layout: '{{bloc.entete}}<svg/onload=__xss(\'layout\')><img src=x onerror=__xss(\'layout-img\')><a href="javascript:__xss(\'layout-a\')">x</a><math><mtext><table><mglyph><style><img src=x onerror=__xss(\'mxss\')></style></mglyph></table></mtext></math>{{bloc.lignes}}{{bloc.totaux}}', footer: '<object data="javascript:__xss(\'obj\')"></object><embed src="javascript:__xss(\'embed\')"><form action="javascript:__xss(\'form\')"><button>ok</button></form>', css: '</style><script>__xss(\'css\')</script>' };
    const setT = db.transaction('settings', 'readwrite');
    const st = setT.objectStore('settings');
    await new Promise((r) => { const q = st.getAll(); q.onsuccess = () => { for (const s of q.result) st.put({ ...s, templates: { ...(s.templates || {}), style: (s.templates || {}).style || {}, types: (s.templates || {}).types || {}, html: evilHtml } }); r(); }; });
    await new Promise((r) => { setT.oncomplete = r; setT.onerror = r; });
    if ([...db.objectStoreNames].includes('docs')) {
      const dt = db.transaction('docs', 'readwrite'); const ds = dt.objectStore('docs');
      await new Promise((r) => { const q = ds.getAll(); q.onsuccess = () => { for (const d of q.result) ds.put({ ...d, snapshot: { ...d.snapshot, template: { ...(d.snapshot?.template || {}), style: d.snapshot?.template?.style || {}, types: d.snapshot?.template?.types || {}, html: evilHtml } } }); r(); }; });
      await new Promise((r) => { dt.oncomplete = r; dt.onerror = r; });
    }
    return count;
  }, PAYLOADS.toString());
  expect(n > 200, `seulement ${n} champs piégés`);
  console.log(`    ${n} champs piégés`);
  await page.reload();
  await page.waitForSelector('.layout');
  await page.waitForTimeout(1000);
});

const go = async (r) => { where = '/' + r; await page.goto(U + '#/' + r); await page.waitForTimeout(500); };
/** survole et fait défiler la vue (déclenche onmouseover, chargements différés) */
const shake = async () => {
  await page.mouse.move(300, 300); await page.mouse.move(700, 500);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(150);
  await page.evaluate(() => { for (const el of [...document.querySelectorAll('main *')].slice(0, 400)) el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); });
};

await step('chaque page (aucun code exécuté)', async () => {
  for (const r of ROUTES) { await go(r); await shake(); }
  expect(!hits.length, hits.slice(0, 5).join(' ; '));
});

await step('chaque fiche : projet (tous les onglets), contact, article, technicien, lieu, véhicule', async () => {
  for (const [list, re] of [['projets', /#\/projets\/[^/?]+$/], ['contacts', /#\/contacts\/[^/?]+$/], ['materiel', /#\/materiel\/[^/?]+$/], ['equipe', /#\/equipe\/[^/?]+$/], ['lieux', /#\/lieux\/[^/?]+$/]]) {
    await go(list);
    const hrefs = await page.$$eval('main a[href^="#/"]', (as) => as.map((a) => a.getAttribute('href')));
    const href = hrefs.find((h) => re.test(h));
    if (!href) continue;
    where = href; await page.goto(U + href); await page.waitForTimeout(600); await shake();
    const tabs = page.locator('main .tabs button');
    for (let i = 0; i < await tabs.count(); i++) { await tabs.nth(i).click().catch(() => {}); where = `${href} onglet ${i}`; await page.waitForTimeout(350); await shake(); }
  }
  expect(!hits.length, hits.slice(0, 5).join(' ; '));
});

await step('chaque document (devis, facture, feuille de route…) : affichage, aperçu des gabarits, impression', async () => {
  const ids = await page.evaluate(async () => {
    const dbName = 'fabevent_' + (localStorage.getItem('fabevent.workspace') || 'principal');
    const db = await new Promise((r) => { const q = indexedDB.open(dbName); q.onsuccess = () => r(q.result); });
    return new Promise((r) => { const q = db.transaction('docs', 'readonly').objectStore('docs').getAll(); q.onsuccess = () => { const seen = new Set(); r(q.result.filter((d) => !seen.has(d.type) && seen.add(d.type)).map((d) => d.id)); }; });
  });
  expect(ids.length > 0, 'aucun document');
  for (const id of ids) {
    await go('documents/' + id); await shake();
    // impression (fenêtre du navigateur) : neutralisée, mais le document est prêt
    await page.evaluate(() => { window.print = () => {}; });
  }
  await go('modeles'); await shake();
  for (const b of await page.locator('main button:has-text("Aperçu")').all()) { await b.click().catch(() => {}); await page.waitForTimeout(300); await page.keyboard.press('Escape'); }
  expect(!hits.length, hits.slice(0, 5).join(' ; '));
});

await step('étiquettes (aperçu, éditeur) et recherche globale avec du code', async () => {
  await go('etiquettes'); await shake();
  await go('modeles?onglet=etiquettes'); await shake();
  const search = page.locator('input[type=search], input[placeholder*="Rechercher"]').first();
  if (await search.count()) { await search.fill('<img src=x onerror=__xss(\'recherche\')>'); await page.waitForTimeout(500); await search.fill('img'); await page.waitForTimeout(500); }
  expect(!hits.length, hits.slice(0, 5).join(' ; '));
});

await step('le code injecté reste visible comme du texte (rien n’est avalé)', async () => {
  await go('contacts');
  const t = await page.locator('main').innerText();
  expect(/<img src=x onerror|<svg\/onload|<script>/.test(t), 'le texte piégé n’apparaît pas en clair');
});

await step('intégré dans un cadre d’un autre site (clickjacking) : FabEvent refuse de s’afficher', async () => {
  const p2 = await ctx.newPage();
  // page d'un autre site (autre origine : 127.0.0.1 au lieu de localhost) qui intègre FabEvent dans un cadre
  const other = `http://127.0.0.1:${PORT}/piege.html`;
  await p2.route(other, (r) => r.fulfill({ contentType: 'text/html', body: `<iframe src="${U}" width="800" height="600"></iframe>` }));
  await p2.goto(other);
  await p2.waitForTimeout(2500);
  const f = p2.frames().find((x) => x !== p2.mainFrame());
  expect(f, 'cadre non chargé');
  await f.waitForLoadState('load'); await p2.waitForTimeout(1500);
  expect(await f.locator('.layout').count() === 0, 'l’application s’affiche dans le cadre');
  expect((await f.locator('body').innerText()).includes('ne s\'affiche pas'), 'message absent');
  await p2.close();
});

console.log(`\n${pass} réussi(s), ${fail} échec(s)`);
if (hits.length) console.log('Codes exécutés :\n  ' + [...new Set(hits)].join('\n  '));
await browser.close();
server.kill();
process.exit(fail || hits.length ? 1 : 0);
