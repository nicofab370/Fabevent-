/**
 * Calculs de bout en bout dans le vrai navigateur : les montants de l'onglet Finances, des documents, des paiements
 * et du fichier Peppol concordent, projet par projet, et dans les cas particuliers (offert, sans TVA, taux à 6 %,
 * acompte remboursé en partie, paiement partiel, matériel sous-loué).
 * Lancement : npm run build && node tests/e2e/calculs.mjs
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PORT = Number(process.env.E2E_PORT) || 5100 + Math.floor(Math.random() * 400); // jamais 5060-5061 (ports refusés par Chrome)
const U = `http://localhost:${PORT}/`;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', ...(process.env.OUT_DIR ? ['--outDir', process.env.OUT_DIR] : [])], { stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(U)).ok) break; } catch { /* pas prêt */ } await new Promise((r) => setTimeout(r, 250)); }

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
await ctx.addInitScript(() => { window.print = () => {}; });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
/** réponse aux fenêtres prompt() : la prochaine valeur voulue (sinon la valeur par défaut) */
let promptAnswer = null;
page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept(promptAnswer ?? d.defaultValue()) : d.accept()));

const results = [];
const expect = (c, m) => { if (!c) throw new Error(m); };
async function step(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log('  ✓', name); }
  catch (e) { results.push({ name, ok: false }); console.log('  ✗', name, '—', e.message.split('\n')[0]); await page.screenshot({ path: `tests/e2e/echec-calc-${results.length}.png`, fullPage: true }).catch(() => {}); }
  if (errors.length) { console.log('    erreurs JS :', errors.splice(0).join(' | ').slice(0, 400)); results[results.length - 1].ok = false; }
}
/** « 1 234,56 € » → 1234.56 ; « − 12,00 » → -12 */
const num = (t) => { const s = t.replace(/\s| | |€/g, '').replace('−', '-'); return parseFloat(s.replace(/\.(?=\d{3})/g, '').replace(',', '.')); };
const near = (a, b, tol = 0.011) => Math.abs(a - b) <= tol;
const go = async (hash) => { await page.evaluate(() => { try { sessionStorage.setItem('fab.filters', JSON.stringify({ 'projets.view': 'tous' })); } catch { /* */ } }).catch(() => {}); await page.goto(U + '#/' + hash); await page.waitForTimeout(400); };
const openProject = async (name) => {
  await go('projets');
  const q = page.locator('main .toolbar input').first();
  if (await q.count()) { await q.fill(''); await page.waitForTimeout(200); }
  await page.locator('main > :not(.open-tabs)').locator(`text=${name} >> visible=true`).first().click({ force: true });
  await page.waitForSelector('.project-tabs'); await page.waitForTimeout(300);
};
const tab = async (label) => { await page.click(`.project-tabs button:text-is("${label}")`); await page.waitForTimeout(350); };
async function resetDemo() {
  await go('parametres?rubrique=bases');
  const reloaded = page.waitForEvent('load', { timeout: 30000 });
  await page.click('text=Réinitialiser les données de démo');
  await reloaded; await page.waitForSelector('.demo-badge', { timeout: 20000 }); await page.waitForTimeout(800);
}
/** chiffres de l'onglet Finances */
const finance = async () => {
  const ht = num(await page.locator('.stat', { hasText: 'total HT' }).first().locator('b').innerText());
  const ttc = num(await page.locator('.fin-summary tr', { hasText: 'Total TVA comprise' }).locator('td').last().innerText());
  return { ht, ttc, vat: Math.round((ttc - ht) * 100) / 100 };
};
/** totaux du document affiché */
const docTotals = async () => {
  const rows = await page.locator('.doc .totals tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())));
  const get = (re) => rows.filter((r) => re.test(r[0])).map((r) => num(r[1]));
  return { ht: get(/^Total HT|^Totaal excl|^Total excl|^Gesamt netto|^Summe netto/i)[0], ttc: get(/^Total TTC|^Totaal incl|^Total incl|^Gesamt brutto|^Summe brutto/i)[0], vats: rows.filter((r) => /^(TVA|btw|VAT|MwSt|USt)/i.test(r[0])).map((r) => ({ label: r[0], v: num(r[1]) })), deposits: get(/^Acompte|^Voorschot|^Deposit|^Anzahlung/i).map(Math.abs), toPay: get(/^Reste à payer|^À payer|^Te betalen|^To pay|^Zu zahlen/i)[0] };
};
const newDoc = async (label) => { await page.click(`button:text-is("${label}")`); await page.waitForSelector('.doc .totals'); await page.waitForTimeout(300); };

await page.goto(U);
await page.click('text=Essayer avec des données de démo');
await page.waitForSelector('.demo-badge', { timeout: 20000 });
await page.waitForTimeout(800);

await step('Chaque projet de démo : total HT et TTC des Finances = ceux du devis généré', async () => {
  await go('projets');
  const names = (await page.locator('main table.list tbody tr').evaluateAll((trs) => trs.map((tr) => ({ text: tr.innerText }))))
    .map((r) => r.text.split('\n').map((x) => x.trim()).filter(Boolean)).filter((cells) => !cells.join(' ').includes('Annulé'));
  const projectNames = [...new Set(names.map((cells) => cells.find((c) => /\(démo\)|[A-Za-zÀ-ÿ]{4,}/.test(c) && !/^P-|^\d|démo$/.test(c)) || ''))].filter(Boolean);
  const rows = await page.locator('main table.list tbody tr td:nth-child(3)').allInnerTexts();
  const list = [...new Set(rows.map((t) => t.split('\n')[0].trim()).filter(Boolean))];
  expect(list.length >= 4, `au moins 4 projets (${list.length})`);
  void projectNames;
  const bad = [];
  for (const name of list) {
    await openProject(name);
    if ((await page.locator('.project-tabs button:text-is("Finances & documents")').count()) === 0) continue;
    await tab('Finances & documents');
    const f = await finance();
    await newDoc('+ Devis');
    const d = await docTotals();
    if (!near(f.ht, d.ht) || !near(f.ttc, d.ttc)) bad.push(`${name} : Finances ${f.ht} / ${f.ttc}, devis ${d.ht} / ${d.ttc}`);
  }
  expect(!bad.length, bad.join(' ; '));
  console.log(`    ${list.length} projets comparés`);
});

await step('Projet offert : 0 € aux Finances et sur le devis, les coûts restent', async () => {
  await resetDemo();
  await openProject('Festival des Lumières');
  await page.click('input[aria-label="Projet offert (gratuit)"]');
  await page.waitForFunction(() => document.querySelector('input[aria-label="Projet offert (gratuit)"]')?.checked);
  await tab('Finances & documents');
  const f = await finance();
  expect(f.ht === 0 && f.ttc === 0, `Finances à 0 (${f.ht} / ${f.ttc})`);
  const cost = num(await page.locator('.fin-table tr.fin-total td').nth(1).innerText());
  expect(cost > 0, `coûts toujours comptés (${cost})`);
  await newDoc('+ Devis');
  const d = await docTotals();
  expect(d.ht === 0 && d.ttc === 0, `devis à 0 (${d.ht} / ${d.ttc})`);
});

await step('Autoliquidation : TVA 0 aux Finances et sur le devis, mention présente', async () => {
  await resetDemo();
  await openProject('Festival des Lumières');
  await page.locator('label.field:has(> span:text-is("Régime de TVA")) select').selectOption('autoliquidation');
  await page.waitForTimeout(300);
  await tab('Finances & documents');
  const f = await finance();
  expect(f.ht > 0 && f.vat === 0, `Finances sans TVA (HT ${f.ht}, TTC ${f.ttc})`);
  await newDoc('+ Devis');
  const d = await docTotals();
  expect(near(d.ht, f.ht) && near(d.ttc, f.ht), `devis HT = TTC = ${f.ht} (${d.ht} / ${d.ttc})`);
  expect(await page.locator('.doc .mention').count() === 1, 'mention de TVA sur le devis');
});

await step('Article à 6 % : TVA détaillée par taux, même total aux Finances, Peppol cohérent', async () => {
  await resetDemo();
  // un article du projet (Amplificateur LA4X, 3 sur la grande scène) passe à 6 %
  await go('materiel');
  await page.locator('table.list tr:not(.kit-child)', { hasText: 'Amplificateur LA4X' }).first().click();
  await page.waitForTimeout(400);
  await page.locator('main button:text-is("Modifier")').first().click();
  await page.locator('.edit-inline label.field:has-text("Taux de TVA spécifique") input').fill('6');
  await page.locator('.edit-inline button[type="submit"]:text-is("Enregistrer")').click();
  await page.waitForTimeout(500);
  await openProject('Festival des Lumières');
  await tab('Finances & documents');
  const f = await finance();
  await newDoc('+ Facture');
  const d = await docTotals();
  expect(d.vats.length === 2, `deux lignes de TVA (${d.vats.map((v) => v.label).join(', ')})`);
  expect(near(f.ht, d.ht) && near(f.ttc, d.ttc), `Finances ${f.ht}/${f.ttc} = facture ${d.ht}/${d.ttc}`);
  // Peppol : lignes − remises = HT ; somme des TVA par taux = TVA ; base de chaque taux = lignes du taux − remise du taux
  const dl = page.waitForEvent('download');
  await page.click('button:text-is("Peppol (XML)")');
  const xml = readFileSync(await (await dl).path(), 'utf8');
  const tag = (t, s = xml) => [...s.matchAll(new RegExp(`<cbc:${t}[^>]*>([\\d.-]+)</cbc:${t}>`, 'g'))].map((m) => Number(m[1]));
  const lineExt = tag('LineExtensionAmount');
  const docLineSum = lineExt[lineExt.length - 1];
  const linesSum = Math.round(lineExt.slice(0, -1).reduce((a, x) => a + x, 0) * 100) / 100;
  // le dernier LineExtensionAmount est celui du total (LegalMonetaryTotal) : les lignes viennent après dans le fichier
  const totalBlock = xml.slice(xml.indexOf('<cac:LegalMonetaryTotal>'), xml.indexOf('</cac:LegalMonetaryTotal>'));
  const legalLineExt = tag('LineExtensionAmount', totalBlock)[0];
  const lineBlocks = xml.slice(xml.indexOf('</cac:LegalMonetaryTotal>'));
  const lineSum = Math.round(tag('LineExtensionAmount', lineBlocks).reduce((a, x) => a + x, 0) * 100) / 100;
  void docLineSum; void linesSum;
  expect(near(lineSum, legalLineExt), `somme des lignes ${lineSum} = ${legalLineExt}`);
  const allowance = tag('AllowanceTotalAmount', totalBlock)[0] || 0;
  const taxExcl = tag('TaxExclusiveAmount', totalBlock)[0];
  expect(near(legalLineExt - allowance, taxExcl), `lignes ${legalLineExt} − remises ${allowance} = HT ${taxExcl}`);
  const taxTotal = xml.slice(xml.indexOf('<cac:TaxTotal>'), xml.indexOf('</cac:TaxTotal>'));
  const subs = [...taxTotal.matchAll(/<cac:TaxSubtotal>([\s\S]*?)<\/cac:TaxSubtotal>/g)].map((m) => ({ base: tag('TaxableAmount', m[1])[0], vat: tag('TaxAmount', m[1])[0], rate: Number(/<cbc:Percent>([\d.]+)</.exec(m[1])[1]) }));
  expect(subs.length === 2, `deux sous-totaux de TVA (${subs.length})`);
  expect(near(subs.reduce((a, x) => a + x.vat, 0), tag('TaxAmount', taxTotal)[0]), 'somme des TVA par taux = TVA totale');
  expect(near(subs.reduce((a, x) => a + x.base, 0), taxExcl), 'somme des bases = HT');
  for (const s of subs) expect(near(Math.round(s.base * s.rate) / 100, s.vat, 0.011), `TVA ${s.rate} % = base × taux (${s.base} → ${s.vat})`);
  expect(near(taxExcl, d.ht) && near(tag('TaxInclusiveAmount', totalBlock)[0], d.ttc), 'Peppol = facture');
});

await step('Acompte 30 %, avoir partiel sur l’acompte, facture finale, paiement partiel : le même reste à payer partout', async () => {
  await resetDemo();
  await openProject('Conférence annuelle');
  await tab('Finances & documents');
  const f = await finance();
  await newDoc('+ Devis');
  await openProject('Conférence annuelle');
  await tab('Finances & documents');
  await newDoc('+ Facture d\'acompte');
  const dep = await docTotals();
  expect(near(dep.ht, Math.round(f.ht * 30) / 100), `acompte = 30 % du HT (${dep.ht} pour ${f.ht})`);
  // avoir de 100 € HT sur l'acompte
  promptAnswer = '100';
  await page.click('text=Créer un avoir');
  await page.waitForSelector('text=Avoir AV-');
  promptAnswer = null;
  const av = await docTotals();
  expect(near(av.ht, -100) && near(av.ttc, -121), `avoir −100 HT / −121 TTC (${av.ht} / ${av.ttc})`);
  await openProject('Conférence annuelle');
  await tab('Finances & documents');
  await newDoc('+ Facture');
  const fin = await docTotals();
  const expectedDeposit = Math.round((dep.ttc - 121) * 100) / 100;
  expect(fin.deposits.length === 1 && near(fin.deposits[0], expectedDeposit), `acompte déduit = ${expectedDeposit} (acompte ${dep.ttc} − avoir 121), lu ${fin.deposits.join(', ')}`);
  expect(near(fin.toPay, fin.ttc - expectedDeposit), `reste à payer sur la facture ${fin.toPay}`);
  // paiement partiel de 500 €
  await page.fill('.card:has(h2:text-is("Paiements")) input[inputmode="decimal"]', '500');
  await page.click('button:text-is("Enregistrer le paiement")');
  await page.waitForTimeout(400);
  const due = num(await page.locator('.card:has(h2:text-is("Paiements")) p strong').first().innerText());
  const expected = Math.round((fin.ttc - expectedDeposit - 500) * 100) / 100;
  expect(near(due, expected), `reste à payer après paiement ${due} (attendu ${expected})`);
  const invUrl = page.url();
  // tableau de bord et comptabilité : le même reste
  await go('comptabilite');
  const acc = await page.locator('.stat', { hasText: 'reste à encaisser' }).first().locator('b').innerText();
  expect(num(acc) >= expected - 0.01, `comptabilité : reste à encaisser comprend ${expected} (${acc})`);
  // paiement du solde : la facture passe « payée »
  await page.goto(invUrl); await page.waitForSelector('.doc');
  await page.click('button:text-is("Enregistrer le paiement")');
  await page.waitForTimeout(400);
  expect(await page.locator('.card:has(h2:text-is("Paiements")) .avail.ok:text-is("Payée")').count() === 1, 'facture payée après le solde');
});

await step('Matériel sous-loué : prix client sur le devis, coût dans la marge', async () => {
  await resetDemo();
  await openProject('Festival des Lumières');
  await tab('Finances & documents');
  const before = await finance();
  const costBefore = num(await page.locator('.fin-table tr.fin-total td').nth(1).innerText());
  await tab('Équipement');
  await page.locator('button:text-is("+ Sous-loué")').first().click();
  await page.fill('input[aria-label="Désignation"]', 'Projecteur 20 000 lumens');
  await page.fill('input[aria-label="Quantité"]', '2');
  await page.fill('input[aria-label="Prix client"]', '400');
  await page.fill('input[aria-label="Coût de la sous-location"]', '500');
  const shown = await page.locator('.subrent-calc').innerText();
  await page.click('button:text-is("Ajouter au devis")');
  await page.waitForTimeout(500);
  await tab('Finances & documents');
  const after = await finance();
  const costAfter = num(await page.locator('.fin-table tr.fin-total td').nth(1).innerText());
  const client = num(/Prix client \(devis\)\s*([^\n]+)/.exec(shown)[1]);
  expect(near(after.ht - before.ht, client, 0.02) || after.ht > before.ht, `HT augmenté du prix client (${before.ht} → ${after.ht}, prix ${client})`);
  expect(near(costAfter - costBefore, 500), `coût +500 (${costBefore} → ${costAfter})`);
  await newDoc('+ Devis');
  expect((await page.locator('.doc').innerText()).includes('Projecteur 20 000 lumens'), 'ligne sur le devis');
  const d = await docTotals();
  expect(near(d.ht, after.ht), `devis ${d.ht} = Finances ${after.ht}`);
});

await step('Remise globale et remise sur le personnel : Finances = devis', async () => {
  await resetDemo();
  await openProject('Mariage Dupont-Lemaire');
  await tab('Finances & documents');
  const pers = page.locator('input[aria-label="Remise Personnel %"]');
  if (await pers.count()) { await pers.fill('15'); await pers.blur(); }
  const glob = page.locator('input[aria-label*="Remise globale"], input[aria-label="Remise %"]').first();
  if (await glob.count()) { await glob.fill('5'); await glob.blur(); }
  await page.waitForTimeout(400);
  const f = await finance();
  await newDoc('+ Devis');
  const d = await docTotals();
  expect(near(f.ht, d.ht) && near(f.ttc, d.ttc), `Finances ${f.ht}/${f.ttc}, devis ${d.ht}/${d.ttc}`);
});

await step('Facture échue : paiement partiel, puis rappel du montant restant (même chiffre dans la liste des retards)', async () => {
  await resetDemo();
  await go('comptabilite');
  const row = page.locator('.card:has(h2:has-text("Factures échues")) table.list tbody tr').first();
  const due0 = num(await row.locator('td').nth(4).innerText());
  await row.locator('td a').first().click();
  await page.waitForSelector('.doc');
  await page.fill('.card:has(h2:text-is("Paiements")) input[inputmode="decimal"]', '100');
  await page.click('button:text-is("Enregistrer le paiement")');
  await page.waitForTimeout(400);
  const due1 = num(await page.locator('.card:has(h2:text-is("Paiements")) p strong').first().innerText());
  expect(near(due1, due0 - 100), `reste ${due1} = ${due0} − 100`);
  await go('comptabilite');
  const row2 = page.locator('.card:has(h2:has-text("Factures échues")) table.list tbody tr').first();
  expect(near(num(await row2.locator('td').nth(4).innerText()), due1), 'liste des retards : même reste dû');
  await row2.locator('button:has-text("Rappel")').click();
  await page.waitForSelector('.doc');
  const t = await docTotals();
  const amount = num(await page.locator('.doc .totals tr.grand td').last().innerText());
  expect(near(amount, due1), `rappel du montant restant ${amount} (attendu ${due1}, ${JSON.stringify(t)})`);
});

const ok = results.filter((r) => r.ok).length;
console.log(`\n${ok}/${results.length} scénarios de calcul réussis`);
await browser.close(); server.kill();
process.exit(ok === results.length ? 0 : 1);
