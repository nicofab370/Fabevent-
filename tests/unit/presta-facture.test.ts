import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientPrestaRules, Contact, PrestaDay, Prestation } from '../../src/types';

/*
 * Mes prestations → facture : le projet et la facture générés reprennent EXACTEMENT les lignes de prestaTotals
 * (TVA 21 % sur tout : prestation, trajet, frais et forfait repas — plus rien à 0 %), et les prestas passent « facturées ».
 * La base Dexie est remplacée par une petite base en mémoire (pas d'IndexedDB sous Node).
 */

type Row = { id: string; [k: string]: unknown };
class FakeTable {
  rows = new Map<string, Row>();
  constructor(public name: string) {}
  private match(q: Record<string, unknown>) { return [...this.rows.values()].filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)); }
  private coll(list: Row[]) {
    return {
      toArray: async () => list.map((r) => ({ ...r })),
      sortBy: async (k: string) => [...list].sort((a, b) => String(a[k] ?? '').localeCompare(String(b[k] ?? ''), undefined, { numeric: true })).map((r) => ({ ...r })),
      modify: async (fn: (r: Row) => void) => { for (const r of list) fn(r); },
      first: async () => list[0],
      count: async () => list.length,
      delete: async () => { for (const r of list) this.rows.delete(r.id); return list.length; },
    };
  }
  async get(id: string) { const r = this.rows.get(id); return r ? { ...r } : undefined; }
  async put(r: Row) { this.rows.set(r.id, { ...r }); return r.id; }
  async bulkPut(rs: Row[]) { for (const r of rs) await this.put(r); }
  async bulkGet(ids: string[]) { return Promise.all(ids.map((id) => this.get(id))); }
  async delete(id: string) { this.rows.delete(id); }
  async update(id: string, ch: Partial<Row>) { const r = this.rows.get(id); if (!r) return 0; this.rows.set(id, { ...r, ...ch }); return 1; }
  async toArray() { return [...this.rows.values()].sort((a, b) => a.id.localeCompare(b.id)).map((r) => ({ ...r })); }
  where(q: Record<string, unknown> | string) {
    if (typeof q === 'string') return { equals: (v: unknown) => this.coll(this.match({ [q]: v })), anyOf: (...v: unknown[]) => this.coll([...this.rows.values()].filter((r) => v.flat().includes(r[q]))) };
    return this.coll([...this.match(q)].sort((a, b) => a.id.localeCompare(b.id)));
  }
  filter(fn: (r: Row) => boolean) { return this.coll([...this.rows.values()].filter(fn)); }
}
const TABLES = ['prestations', 'contacts', 'projects', 'subprojects', 'costs', 'docs', 'lines', 'crew', 'vehicleAssignments', 'people', 'vehicles', 'equipment', 'categories', 'settings'];
const fake = vi.hoisted(() => ({ db: {} as Record<string, unknown>, counters: {} as Record<string, number>, company: { name: 'FabEvent' } as Record<string, unknown>, series: undefined as undefined | { id: string; prefix: string } }));

vi.mock('../../src/db', () => ({
  db: fake.db,
  DEFAULT_DOC_STYLE: {},
  TABLES: [],
  currentWorkspace: () => 'test',
  defaultSettings: {},
  getSettings: async () => ({ company: { ...fake.company }, vatRate: 21, paymentDays: 30, quoteValidityDays: 30, counters: {}, factors: [1], factorExtraPerDay: 0, footer: '', presta: { perKm: 0.4, homeAddress: 'Liège', seriesId: fake.series?.id }, numberSeries: fake.series ? [{ ...fake.series, name: 'Prestas', next: 1, types: ['facture'] }] : undefined }),
  nextNumber: async (k: string) => { fake.counters[k] = (fake.counters[k] || 0) + 1; return `${k}-2026-${String(fake.counters[k]).padStart(3, '0')}`; },
  resumeNumberingAt: async (num: string) => { const m = /^([A-Z]+)-\d{4}-(\d+)$/.exec(num); if (!m) return false; fake.counters[m[1]] = +m[2]; return true; },
  nextSeriesNumber: async (id: string) => (fake.series?.id === id ? `${fake.series.prefix}001` : null),
}));

const { createPrestaInvoice, prestaInvoiceLines, prestaInvoiceName, undoPrestaInvoice } = await import('../../src/prestaInvoice');
const { refreshDocument, renumberDocument } = await import('../../src/documents');
const { buildDocHtml } = await import('../../src/components/DocRender');
const { effectiveRules, prestaTotals } = await import('../../src/prestations');

const t = '2026-01-01T00:00:00.000Z';
let n = 0;
const day = (date: string, extra: Partial<PrestaDay> = {}): PrestaDay => ({ id: 'j' + ++n, date, start: '08:00', end: '16:00', ...extra });
const presta = (extra: Partial<Prestation> = {}): Prestation => ({
  id: 'p' + ++n, createdAt: t, updatedAt: t, contactId: 'c1', title: 'Montage', location: 'Namur', start: '2026-12-12T08:00', end: '2026-12-12T16:00',
  days: [day('2026-12-12')], status: 'completee', source: 'manuel', oneWayKm: 80, ...extra,
});
// frais en débours (sans TVA) : les montants des tests ci-dessous ; la TVA des frais a ses propres tests
const rules: ClientPrestaRules = { rateMode: 'forfait', dayRate: 300, dayHours: 8, overtimeRate: 40, travel: 'franchise', freeKm: 50, perKm: 0.45, mealAllowance: 15, billing: 'mois', parkingVat: 'en_plus', expenseVat: 'en_plus' };
const client: Contact = { id: 'c1', createdAt: t, updatedAt: t, type: 'client', company: 'Sono Plus', prestaRules: rules };
const settings = { presta: { perKm: 0.4 } };
const tbl = (k: string) => fake.db[k] as FakeTable;

beforeEach(async () => {
  for (const k of Object.keys(fake.db)) delete fake.db[k];
  for (const k of TABLES) fake.db[k] = new FakeTable(k);
  fake.db.transaction = async (...a: unknown[]) => (a[a.length - 1] as () => unknown)();
  for (const k of Object.keys(fake.counters)) delete fake.counters[k];
  fake.company = { name: 'FabEvent' };
  await tbl('contacts').put(client as unknown as Row);
});

describe('facture de mes prestations', () => {
  it('brouillon : frais ajoutés au projet → mise à jour (même numéro) ; défaire supprime tout le projet', async () => {
    const p = presta();
    await tbl('prestations').put(p as unknown as Row);
    const doc = await createPrestaInvoice([p.id]);
    await tbl('costs').put({ id: 'x1', projectId: doc.projectId, label: 'Location console', amount: 0, qty: 1, price: 100, billable: true });
    const fresh = await refreshDocument(doc.id);
    expect(fresh.number).toBe(doc.number);
    expect(fresh.snapshot.totalHT).toBe(Math.round((doc.snapshot.totalHT + 100) * 100) / 100);
    expect(fresh.snapshot.payment).toEqual(doc.snapshot.payment);
    await undoPrestaInvoice(doc.id);
    expect(await tbl('projects').get(doc.projectId)).toBeUndefined();
    for (const k of ['crew', 'vehicleAssignments', 'costs', 'subprojects']) expect(await tbl(k).toArray()).toEqual([]);
    expect((await tbl('prestations').get(p.id))?.status).toBe('completee');
  });

  it('une presta : montant = prestaTotals, TVA par taux, presta facturée', async () => {
    const p = presta({ days: [day('2026-12-12', { start: '08:00', end: '19:00', breakMinutes: 60 })], expenses: [{ id: 'e1', type: 'parking', amount: 12.5 }] });
    await tbl('prestations').put(p as unknown as Row);
    const expected = prestaTotals(p, effectiveRules(client, p), settings);
    // 300 + 2 h sup. × 40 + 2 × (80 − 50) km × 0,45 = 407 ; + repas 15 + parking 12,50 (TVA en plus) = 434,50, tout à 21 %
    expect(expected.baseHT).toBe(434.5);
    expect(expected.frais).toBe(0); // plus de frais à 0 %

    const doc = await createPrestaInvoice([p.id]);
    expect(doc.type).toBe('facture');
    expect(doc.number).toBe('F-2026-001');
    expect(doc.snapshot.totalHT).toBe(expected.totalHT);
    expect(doc.snapshot.vat).toBe(expected.tva);
    expect(doc.snapshot.totalTTC).toBe(expected.totalTTC);
    expect(doc.snapshot).toMatchObject({ vatRate: 21, vatBreakdown: undefined }); // un seul taux
    // rangé comme un projet : une salle pour la presta, ses jours en intertitres, avec le technicien (vrais horaires) et le trajet
    expect(doc.snapshot.subprojects).toHaveLength(1);
    const sp = doc.snapshot.subprojects[0];
    expect(sp.name).toBe('Montage');
    expect(sp.prestaDays).toEqual([{ date: '2026-12-12', title: 'Samedi 12/12/2026' }]);
    expect(sp.crew.map((c) => [c.function, c.start, c.end, c.unit, c.total, c.overtime])).toEqual([['Technicien', '2026-12-12T08:00', '2026-12-12T19:00', 'jour', 380, 2]]);
    expect(sp.vehicles.map((v) => [v.km, v.price])).toEqual([[60, 27]]);
    // forfait repas daté du jour ; parking sans date : à la fin de la presta (TVA 21 %)
    expect(doc.snapshot.extras?.map((x) => [x.label, x.total, x.vatRate, x.subId === sp.subId, x.date])).toEqual([['Forfait repas 12/12/2026', 15, 21, true, '2026-12-12'], ['Parking', 12.5, 21, true, undefined]]);
    expect(doc.snapshot.extrasTitle).toBeUndefined();

    const project = await tbl('projects').get(doc.projectId);
    expect(project?.name).toBe('Prestation technicien – Sono Plus – 12/12/2026');
    expect(project?.clientId).toBe('c1');
    const saved = await tbl('prestations').get(p.id);
    expect(saved?.status).toBe('facturee');
    expect(saved?.docId).toBe(doc.id);
    // le document enregistré porte bien le même total
    expect((await tbl('docs').get(doc.id))?.snapshot).toMatchObject({ totalHT: expected.totalHT, totalTTC: expected.totalTTC });
  });

  it('parking refacturé TVA comprise : 21 % sur le parking, total = prestaTotals', async () => {
    await tbl('contacts').put({ ...client, prestaRules: { ...rules, parkingVat: 'comprise' } } as unknown as Row);
    const p = presta({ expenses: [{ id: 'e1', type: 'parking', amount: 12.1, date: '2026-12-12' }] });
    await tbl('prestations').put(p as unknown as Row);
    const doc = await createPrestaInvoice([p.id]);
    // 300 + 27 (trajet) + 10 (parking HT) + 15 (forfait repas, TVA en plus) = 352, tout à 21 %
    expect(doc.snapshot).toMatchObject({ totalHT: 352, vat: 73.92, vatBreakdown: undefined });
    expect(doc.snapshot.extras?.find((x) => x.label === 'Parking')).toMatchObject({ total: 10, vatRate: 21 });
    expect((await tbl('costs').toArray()).find((c) => c.label === 'Parking')).toMatchObject({ amount: 10 });
  });

  it('plus rien à 0 % : pas de mention des débours ; franchise des petites entreprises : aucune TVA, mention propre', async () => {
    const p = presta({ expenses: [{ id: 'e1', type: 'parking', amount: 8, date: '2026-12-12' }] });
    await tbl('prestations').put(p as unknown as Row);
    const doc = await createPrestaInvoice([p.id]);
    expect(doc.snapshot.vatMention || '').not.toMatch(/débours/i);
    expect(doc.snapshot).toMatchObject({ vatRate: 21, vatBreakdown: undefined });
    expect(buildDocHtml(doc)).not.toMatch(/TVA 0 %/);
    // facture à plusieurs taux (autre document) : base HT de chaque taux, et le taux sur la ligne qui diffère
    const mixed = { ...doc, snapshot: { ...doc.snapshot, vatBreakdown: [{ rate: 21, ht: 300, vat: 63 }, { rate: 6, ht: 8, vat: 0.48 }],
      extras: [{ label: 'Parking', qty: 1, unitPrice: 8, total: 8, vatRate: 6 }] } };
    const html = buildDocHtml(mixed).replace(/\s+/g, ' ');
    expect(html).toMatch(/TVA 6 % sur 8,00/);
    expect(html).toMatch(/TVA 21 % sur 300,00/);
    expect(html).toMatch(/Parking[^<]*(<[^>]*>[^<]*)*?· TVA 6 %/);

    fake.company = { name: 'FabEvent', vatFranchise: true };
    const q = presta({ title: 'Salon' });
    await tbl('prestations').put(q as unknown as Row);
    const f = await createPrestaInvoice([q.id]);
    expect(f.snapshot).toMatchObject({ vatRegime: 'exonere', vat: 0, vatMention: 'Régime particulier de franchise des petites entreprises.' });
    expect(f.snapshot.totalTTC).toBe(f.snapshot.totalHT);
  });

  it('changer le numéro d’une facture : la numérotation reprend après, sans doublon', async () => {
    const mk = async (d: string) => { const p = presta({ title: 'J' + d, start: `2026-12-${d}T08:00`, days: [day(`2026-12-${d}`)] }); await tbl('prestations').bulkPut([p] as unknown as Row[]); return createPrestaInvoice([p.id]); };
    const a = await mk('02');
    const r = await renumberDocument(a.id, 'F-2026-040');
    expect(r).toMatchObject({ resumed: true, doc: { number: 'F-2026-040' } });
    expect(r.doc.snapshot.payment?.communication).toMatch(/^\+\+\+\d{3}\/\d{4}\/\d{5}\+\+\+$/);
    const b = await mk('03');
    expect(b.number).toBe('F-2026-041');
    await expect(renumberDocument(b.id, 'F-2026-040')).rejects.toThrow('déjà pris');
    // on redescend à 039 : la suivante saute 040, déjà pris
    await renumberDocument(b.id, 'F-2026-039');
    expect((await mk('04')).number).toBe('F-2026-041');
  });

  it('facture de prestas : suit la série de numéros choisie pour Mes prestations', async () => {
    const a = presta({ title: 'MGS', start: '2026-12-05T08:00', days: [day('2026-12-05')] });
    await tbl('prestations').bulkPut([a] as unknown as Row[]);
    fake.series = { id: 's1', prefix: 'TECH-2026-' };
    try { expect((await createPrestaInvoice([a.id])).number).toBe('TECH-2026-001'); } finally { fake.series = undefined; }
  });

  it('récap : une presta sans lieu ne reprend pas le lieu d’une autre', async () => {
    const a = presta({ title: 'MGS', location: 'Tour & Taxis', start: '2026-12-05T08:00', days: [day('2026-12-05')] });
    const b = presta({ title: 'Salon', location: '', start: '2026-12-19T08:00', days: [day('2026-12-19')] });
    await tbl('prestations').bulkPut([a, b] as unknown as Row[]);
    const doc = await createPrestaInvoice([a.id, b.id]);
    expect((await tbl('projects').get(doc.projectId))?.venue).toBeUndefined();
    expect(doc.snapshot.subprojects.map((x) => [x.name.split(' — ')[0], x.venue])).toEqual([['MGS', 'Tour & Taxis'], ['Salon', undefined]]);
  });

  it('récap mensuel : somme des prestaTotals, une salle par presta, ses jours en intertitres', async () => {
    const a = presta({ title: 'Concert', start: '2026-12-05T08:00', days: [day('2026-12-05')] });
    const b = presta({ title: 'Salon', start: '2026-12-19T08:00', days: [day('2026-12-19'), day('2026-12-20', { hours: 10 })], expenses: [{ id: 'e2', type: 'repas', amount: 18.9 }] });
    await tbl('prestations').bulkPut([a, b] as unknown as Row[]);
    const sum = [a, b].map((p) => prestaTotals(p, effectiveRules(client, p), settings));
    const doc = await createPrestaInvoice([b.id, a.id]);
    expect(doc.snapshot.totalHT).toBe(Math.round(sum.reduce((x, s) => x + s.totalHT, 0) * 100) / 100);
    expect(doc.snapshot.totalTTC).toBe(Math.round(sum.reduce((x, s) => x + s.totalTTC, 0) * 100) / 100);
    // une salle par presta, ses jours en intertitres
    expect(doc.snapshot.subprojects.map((x) => [x.name, x.crew.length, x.vehicles.length, x.prestaDays?.map((d) => d.title)])).toEqual([
      ['Concert', 1, 1, ['Samedi 05/12/2026']], ['Salon', 2, 2, ['Samedi 19/12/2026', 'Dimanche 20/12/2026']],
    ]);
    // 10 h le 20/12 : 2 h sup. sur ce jour-là
    expect(doc.snapshot.subprojects[1].crew.map((c) => [c.start, c.end, c.total, c.overtime])).toEqual([['2026-12-19T08:00', '2026-12-19T16:00', 300, undefined], ['2026-12-20T08:00', '2026-12-20T18:00', 380, 2]]);
    // forfait repas sous son jour ; repas sans date : à la fin de sa presta
    expect(doc.snapshot.extras?.map((x) => [x.label, doc.snapshot.subprojects.find((sp) => sp.subId === x.subId)?.name, x.date])).toEqual([
      ['Forfait repas 05/12/2026', 'Concert', '2026-12-05'], ['Forfait repas 19/12/2026', 'Salon', '2026-12-19'],
      ['Forfait repas 20/12/2026', 'Salon', '2026-12-20'], ['Repas', 'Salon', undefined],
    ]);
    // rendu : la presta en titre une seule fois, ses jours en intertitres, total du jour, sous-total de la presta
    const html = buildDocHtml(doc).replace(/\s+/g, ' ');
    expect(html.match(/<h2>Salon<\/h2>/g)).toHaveLength(1);
    expect(html).toMatch(/class="pday"><td colspan="3">Dimanche 20\/12\/2026<\/td>/i);
    expect(html).toMatch(/<td>Forfait repas<\/td>/);
    expect(html).toMatch(/08:00 – 18:00 · 1 j \+ 2 h sup\./);
    expect(html).toMatch(/Total du jour/);
    expect(html).toMatch(/class="pday"><td colspan="3">Autres frais<\/td>/i);
    expect(html).toMatch(/Sous-total Salon :/);
    expect(html).not.toMatch(/Salon — /);
    expect((await tbl('projects').get(doc.projectId))?.name).toBe('Prestation technicien – Sono Plus – décembre 2026');
    for (const p of [a, b]) expect((await tbl('prestations').get(p.id))?.status).toBe('facturee');
    expect(prestaInvoiceLines([a, b], client, settings).totalHT).toBe(doc.snapshot.totalHT);
  });

  it('lignes ajoutées à la main : sur la facture, avec leur taux de TVA', async () => {
    const p = presta({ days: [day('2026-12-12')] });
    await tbl('prestations').put(p as unknown as Row);
    const base = prestaTotals(p, effectiveRules(client, p), settings);
    const extras = [
      { label: 'Location de mon pupitre', qty: 2, price: 50, vat: 21 },
      { label: 'Livre technique', qty: 1, price: 20, vat: 6 },
      { label: '', qty: 1, price: 0, vat: 21 }, // ligne vide : ignorée
    ];
    const lines = prestaInvoiceLines([p], client, settings, extras);
    expect(lines.lignes.filter((l) => !l.prestaId).map((l) => [l.libellé, l.totalHT, l.tva])).toEqual([['Location de mon pupitre', 100, 21], ['Livre technique', 20, 6]]);
    expect(lines.totalHT).toBe(Math.round((base.totalHT + 120) * 100) / 100);
    expect(lines.tva).toBe(Math.round((base.tva + 21 + 1.2) * 100) / 100);
    const doc = await createPrestaInvoice([p.id], { extras });
    expect(doc.snapshot.totalHT).toBe(lines.totalHT);
    expect(doc.snapshot.vat).toBe(lines.tva);
    expect(doc.snapshot.extras?.slice(-2).map((x) => [x.label, x.total, x.vatRate])).toEqual([['Location de mon pupitre', 100, 21], ['Livre technique', 20, 6]]);
  });

  it('prestas sur deux mois : nom du projet = la période, pas un seul mois', async () => {
    const a = presta({ title: 'Concert', start: '2026-11-28T08:00', days: [day('2026-11-28')] });
    const b = presta({ title: 'Salon', start: '2026-12-03T08:00', days: [day('2026-12-03')] });
    await tbl('prestations').bulkPut([a, b] as unknown as Row[]);
    const doc = await createPrestaInvoice([a.id, b.id]);
    expect((await tbl('projects').get(doc.projectId))?.name).toBe('Prestation technicien – Sono Plus – 28/11/2026 au 03/12/2026');
  });

  it('refuse une presta non complétée ou déjà facturée, et deux clients', async () => {
    const a = presta({ status: 'a_completer' });
    const b = presta({ status: 'facturee' });
    const c = presta({ contactId: 'c2' });
    const d = presta();
    await tbl('prestations').bulkPut([a, b, c, d] as unknown as Row[]);
    await expect(createPrestaInvoice([a.id])).rejects.toThrow(/pas encore complétée/);
    await expect(createPrestaInvoice([b.id])).rejects.toThrow(/déjà facturée/);
    await expect(createPrestaInvoice([c.id, d.id])).rejects.toThrow(/même client/);
    expect((await tbl('docs').toArray()).length).toBe(0);
    expect((await tbl('prestations').get(a.id))?.status).toBe('a_completer');
  });

  it('nom du projet : jour, période ou mois', () => {
    expect(prestaInvoiceName([presta({ days: [day('2026-12-12'), day('2026-12-13')] })], client, false)).toBe('Prestation technicien – Sono Plus – 12/12/2026 au 13/12/2026');
  });
});
