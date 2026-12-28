import { describe, expect, it } from 'vitest';
import { roundHours, billedTravelKm, effectiveRules, prestaDayHours, prestasToInvoice, prestaDayTitle, prestaTotals, statusAfterEnd, toggleStep, travelDestination } from '../../src/prestations';
import type { ClientPrestaRules, Contact, PrestaDay, Prestation } from '../../src/types';

/* Mes prestations : heures, tarifs, trajet (franchise, dépôt), frais TTC, forfait repas, regroupement mensuel. */

const t = '2026-01-01T00:00:00.000Z';
let n = 0;
const day = (date: string, extra: Partial<PrestaDay> = {}): PrestaDay => ({ id: 'j' + ++n, date, start: '08:00', end: '16:00', ...extra });
const presta = (extra: Partial<Prestation> = {}): Prestation => ({
  id: 'p' + ++n, createdAt: t, updatedAt: t, contactId: 'c1', title: 'Montage', location: 'Liège', start: '2026-12-12T08:00', end: '2026-12-12T16:00',
  days: [day('2026-12-12')], status: 'completee', source: 'manuel', ...extra,
});
const client = (id: string, company: string, prestaRules?: ClientPrestaRules): Contact => ({ id, createdAt: t, updatedAt: t, type: 'client', company, prestaRules });
const settings = { presta: { perKm: 0.4 } };

describe('heures prestées', () => {
  it('fin − début − pause, nuit, ou heures saisies', () => {
    expect(prestaDayHours({ start: '08:00', end: '17:30', breakMinutes: 30 })).toBe(9);
    expect(prestaDayHours({ start: '20:00', end: '02:00' })).toBe(6);
    expect(prestaDayHours({ hours: 7.5, start: '08:00', end: '20:00' })).toBe(7.5);
    expect(prestaDayHours({})).toBe(0);
  });
});

describe('tarifs', () => {
  it('forfait journée + heures sup. au taux fixe', () => {
    const p = presta({ days: [day('2026-12-12', { start: '08:00', end: '19:00', breakMinutes: 60 })] }); // 10 h
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', { rateMode: 'forfait', dayRate: 300, dayHours: 8, overtimeRate: 40 }), p), settings);
    expect(r.lignes.map((l) => [l.kind, l.quantité, l.prixUnitaire, l.totalHT, l.tva])).toEqual([['jour', 1, 300, 300, 21], ['heures_sup', 2, 40, 80, 21]]);
    expect(r).toMatchObject({ baseHT: 380, tva: 79.8, totalHT: 380, totalTTC: 459.8, heures: 10, heuresSup: 2 });
  });

  it('pas de ligne d’heures sup. dans le forfait', () => {
    const p = presta();
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', { dayRate: 300 }), p), settings);
    expect(r.lignes.map((l) => l.kind)).toEqual(['jour']);
  });

  it('taux horaire × heures', () => {
    const p = presta({ days: [day('2026-12-12', { hours: 6.5 })] });
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', { rateMode: 'horaire', hourlyRate: 45, roundMinutes: 0 }), p), settings);
    expect(r.lignes).toHaveLength(1);
    expect(r.lignes[0]).toMatchObject({ quantité: 6.5, unité: 'h', totalHT: 292.5, tva: 21 });
    expect(r.totalTTC).toBe(353.93);
  });

  it('arrondi des heures : à l\'heure par défaut, au quart d\'heure si le client le veut', () => {
    // 8 h 00 → 17 h 50 = 9 h 50
    const p = presta({ days: [day('2026-12-12', { start: '08:00', end: '17:50' })] });
    const hourly = (round?: number) => prestaTotals(p, effectiveRules(client('c1', 'A', { rateMode: 'horaire', hourlyRate: 40, ...(round != null ? { roundMinutes: round } : {}) }), p), settings);
    expect(hourly().heures).toBe(10); // défaut : à l'heure
    expect(hourly(15).heures).toBe(9.75); // Arto : au quart d'heure
    expect(hourly(30).heures).toBe(10);
    expect(hourly(0).heures).toBe(9.83);
    // forfait 8 h au quart d'heure : 1,75 h sup. ; à l'heure : 2 h sup.
    const forfait = (round: number) => prestaTotals(p, effectiveRules(client('c1', 'A', { rateMode: 'forfait', dayRate: 300, dayHours: 8, overtimeRate: 40, roundMinutes: round }), p), settings).heuresSup;
    expect(forfait(15)).toBe(1.75);
    expect(forfait(60)).toBe(2);
    expect(roundHours(9.1, 15)).toBe(9);
    expect(roundHours(9.13, 15)).toBe(9.25);
    expect(roundHours(9.5, 60)).toBe(10);
  });

  it('montant libre (surcharge de la presta)', () => {
    const p = presta({ freeAmount: 650, rules: { rateMode: 'libre' }, days: [day('2026-12-12'), day('2026-12-13')] });
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', { rateMode: 'forfait', dayRate: 300 }), p), settings);
    expect(r.lignes.map((l) => [l.kind, l.totalHT])).toEqual([['libre', 650]]);
    expect(r.totalTTC).toBe(786.5);
  });
});

describe('trajet', () => {
  it('franchise : max(0, aller − seuil) × 2', () => {
    expect(billedTravelKm(80, { travel: 'franchise', freeKm: 50 })).toBe(60);
    expect(billedTravelKm(40, { travel: 'franchise', freeKm: 50 })).toBe(0);
    expect(billedTravelKm(80, { travel: 'franchise' })).toBe(60); // seuil par défaut 50
    expect(billedTravelKm(80, { travel: 'franchise', freeKm: 50 }, 2)).toBe(120);
    expect(billedTravelKm(80, { travel: 'aucun' })).toBe(0);
  });

  it('complet : aller-retour complet', () => {
    expect(billedTravelKm(80, { travel: 'complet' })).toBe(160);
    const p = presta({ oneWayKm: 80 });
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', { dayRate: 300, travel: 'complet', perKm: 0.5 }), p), settings);
    expect(r.lignes[1]).toMatchObject({ kind: 'trajet', quantité: 160, prixUnitaire: 0.5, totalHT: 80, tva: 21 });
    expect(r.lignes[1].libellé).toBe('Déplacement 12/12/2026 : 2 × 80 km');
  });

  it('franchise dans les totaux, libellé clair, prix au km des réglages', () => {
    const p = presta({ oneWayKm: 80 });
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', { dayRate: 300, travel: 'franchise' }), p), settings);
    expect(r.lignes[1]).toMatchObject({ quantité: 60, prixUnitaire: 0.4, totalHT: 24 });
    expect(r.lignes[1].libellé).toBe('Déplacement 12/12/2026 : 2 × (80 − 50) km');
    const near = presta({ oneWayKm: 40 });
    expect(prestaTotals(near, effectiveRules(client('c1', 'A', { travel: 'franchise' }), near), settings).lignes.some((l) => l.kind === 'trajet')).toBe(false);
  });

  it('véhicule de la boîte : destination = dépôt du client', () => {
    const rules: ClientPrestaRules = { travel: 'complet', depotAddress: 'Rue du Dépôt 1, Namur', depotKm: 30, perKm: 0.5 };
    const p = presta({ oneWayKm: 80, companyVehicle: true });
    expect(travelDestination(p, rules)).toEqual({ kind: 'depot', address: 'Rue du Dépôt 1, Namur', km: 30 });
    expect(travelDestination({ ...p, companyVehicle: false }, rules)).toEqual({ kind: 'lieu', address: 'Liège', km: 80 });
    // case cochée sur un seul jour
    expect(travelDestination({ ...p, companyVehicle: false }, rules, { companyVehicle: true }).kind).toBe('depot');
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', rules), p), settings);
    expect(r.lignes.find((l) => l.kind === 'trajet')).toMatchObject({ quantité: 60, totalHT: 30 });
  });

  it('plusieurs jours : un trajet par jour (nombre d’allers-retours modifiable)', () => {
    const p = presta({ oneWayKm: 80, days: [day('2026-12-12'), day('2026-12-13', { trips: 2 }), day('2026-12-14', { trips: 0 })] });
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', { dayRate: 300, travel: 'franchise', freeKm: 50 }), p), settings);
    const trajets = r.lignes.filter((l) => l.kind === 'trajet');
    expect(trajets.map((l) => [l.date, l.quantité])).toEqual([['2026-12-12', 60], ['2026-12-13', 120]]);
    expect(trajets[1].libellé).toBe('Déplacement 13/12/2026 : 2 allers-retours × 2 × (80 − 50) km');
    expect(r.lignes.filter((l) => l.kind === 'jour')).toHaveLength(3);
    expect(r).toMatchObject({ km: 180, trajetHT: 72, prestationHT: 900, baseHT: 972 });
  });
});

describe('frais et repas', () => {
  it('ancien réglage « débours (sans TVA) » : compté TVA comprise, plus rien à 0 %', () => {
    const p = presta({ expenses: [{ id: 'f1', type: 'parking', label: 'Parking gare', amount: 12.1 }, { id: 'f2', type: 'repas', amount: 18.15 }] });
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', { dayRate: 300, parkingVat: 'sans', expenseVat: 'sans' }), p), settings);
    expect(r.lignes.filter((l) => l.kind === 'frais').map((l) => [l.libellé, l.totalHT, l.tva])).toEqual([['Parking : Parking gare', 10, 21], ['Repas', 15, 21]]);
    expect(r).toMatchObject({ baseHT: 325, tva: 68.25, frais: 0, totalHT: 325, totalTTC: 393.25 });
  });

  it('parking refacturé TVA comprise dans le ticket, ou TVA en plus', () => {
    const p = presta({ expenses: [{ id: 'f1', type: 'parking', amount: 12.1 }, { id: 'f2', type: 'repas', amount: 18 }] });
    const run = (parkingVat?: 'sans' | 'comprise' | 'en_plus') => prestaTotals(p, effectiveRules(client('c1', 'A', { dayRate: 300, parkingVat, expenseVat: 'en_plus' }), p), settings);
    const park = (r: ReturnType<typeof run>) => r.lignes.find((l) => l.ref === 'f1')!;
    expect(park(run('sans'))).toMatchObject({ prixUnitaire: 10, tva: 21 }); // ancien « débours » : TVA comprise
    // par défaut : TVA comprise dans le ticket
    expect(park(run())).toMatchObject({ prixUnitaire: 10, tva: 21 });
    const inc = run('comprise');
    expect(park(inc)).toMatchObject({ prixUnitaire: 10, totalHT: 10, tva: 21 });
    expect(inc).toMatchObject({ baseHT: 328, prestationHT: 300, tva: 68.88, frais: 0, totalTTC: 396.88 });
    const plus = run('en_plus');
    expect(park(plus)).toMatchObject({ prixUnitaire: 12.1, tva: 21 });
    expect(plus).toMatchObject({ baseHT: 330.1, tva: 69.32, frais: 0 });
    expect(plus.lignes.find((l) => l.ref === 'f2')).toMatchObject({ tva: 21 });
  });

  it('TVA des frais par défaut : comprise (forfait repas et frais) ; presta figée avant ce réglage : aussi TVA comprise', () => {
    const p = presta({ expenses: [{ id: 'f1', type: 'repas', amount: 12.1 }, { id: 'f2', type: 'autre', amount: 6.05 }] });
    const c = client('c1', 'A', { dayRate: 300, mealAllowance: 15 });
    const r = prestaTotals(p, effectiveRules(c, p), settings);
    expect(r.lignes.filter((l) => l.tva === 21 && l.kind !== 'jour').map((l) => [l.kind, l.totalHT])).toEqual([['repas', 12.4], ['frais', 10], ['frais', 5]]);
    expect(r).toMatchObject({ prestationHT: 300, frais: 0 });
    // forfait repas en plus : 15 HT + 21 %
    const plus = prestaTotals(p, effectiveRules(client('c1', 'A', { dayRate: 300, mealAllowance: 15, expenseVat: 'en_plus' }), p), settings);
    expect(plus.lignes.find((l) => l.kind === 'repas')).toMatchObject({ totalHT: 15, tva: 21 });
    // validée avant (tarifs figés sans ces réglages) : TVA comprise aussi
    const old = { ...p, frozen: { at: '2026-11-01T00:00:00.000Z', rateMode: 'forfait' as const, dayRate: 300, mealAllowance: 15 } };
    expect(prestaTotals(old, effectiveRules(c, old), settings).lignes.filter((l) => l.kind !== 'jour').map((l) => l.tva)).toEqual([21, 21, 21]);
    // validée maintenant : le réglage est figé avec les tarifs
    expect(freezeRules(c, settings)).toMatchObject({ parkingVat: 'comprise', expenseVat: 'comprise' });
  });

  it('forfait repas du client par jour (sauf jour décoché)', () => {
    const p = presta({ days: [day('2026-12-12'), day('2026-12-13'), day('2026-12-14', { meal: false })] });
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', { dayRate: 300, mealAllowance: 15, expenseVat: 'en_plus' }), p), settings);
    expect(r.lignes.filter((l) => l.kind === 'repas').map((l) => [l.date, l.quantité, l.totalHT, l.tva])).toEqual([['2026-12-12', 1, 15, 21], ['2026-12-13', 1, 15, 21]]);
    expect(r).toMatchObject({ baseHT: 930, tva: 195.3, frais: 0, totalTTC: 1125.3 });
  });

  it('lignes regroupées par jour : prestation, heures sup., trajet, repas et frais du jour ; frais sans date à la fin', () => {
    const p = presta({
      oneWayKm: 80,
      days: [day('2026-12-15', { start: '08:00', end: '18:30', breakMinutes: 30 }), day('2026-12-16')],
      expenses: [
        { id: 'f1', type: 'parking', label: 'Flagey', amount: 8, date: '2026-12-15' },
        { id: 'f2', type: 'autre', label: 'Câble', amount: 5 },
        { id: 'f3', type: 'repas', amount: 17.5, date: '2026-12-16' },
      ],
    });
    const r = prestaTotals(p, effectiveRules(client('c1', 'A', { dayRate: 300, overtimeRate: 35, mealAllowance: 15, travel: 'franchise', freeKm: 50, perKm: 0.45 }), p), settings);
    expect(r.lignes.map((l) => [l.kind, l.date ?? ''])).toEqual([
      ['jour', '2026-12-15'], ['heures_sup', '2026-12-15'], ['trajet', '2026-12-15'], ['repas', '2026-12-15'], ['frais', '2026-12-15'],
      ['jour', '2026-12-16'], ['trajet', '2026-12-16'], ['repas', '2026-12-16'], ['frais', '2026-12-16'],
      ['frais', ''],
    ]);
    expect(r.lignes[1]).toMatchObject({ libellé: 'Heures supplémentaires 15/12/2026 (au-delà de 8 h)', quantité: 2, totalHT: 70 });
    expect(r.heuresSup).toBe(2);
  });

  it('badges d\'étape cumulables : un tap ajoute, un second retire', () => {
    expect(toggleStep(undefined, 'Montage')).toBe('Montage');
    expect(toggleStep('Montage', 'Presta')).toBe('Montage + Presta');
    expect(toggleStep('Presta', 'Montage')).toBe('Montage + Presta');
    expect(toggleStep('Montage + Presta', 'Montage')).toBe('Presta');
    expect(toggleStep('Repérage', 'Presta')).toBe('Repérage + Presta');
    expect(toggleStep('Presta', 'Presta')).toBe('');
  });

  it('titre d\'un jour : jour de la semaine, date et étape', () => {
    expect(prestaDayTitle({ date: '2026-12-15', label: 'Montage' })).toBe('Mardi 15/12/2026 — Montage');
    expect(prestaDayTitle({ date: '2026-12-13' })).toBe('Dimanche 13/12/2026');
  });
});

describe('statut et facturation', () => {
  it('planifiée → à compléter quand la fin est passée', () => {
    const p = presta({ status: 'planifiee', end: '2026-12-12T16:00', days: [day('2026-12-12', { start: '20:00', end: '02:00' })] });
    expect(statusAfterEnd(p, new Date('2026-12-12T23:00'))).toBe('planifiee'); // fin le lendemain à 2 h
    expect(statusAfterEnd(p, new Date('2026-12-13T03:00'))).toBe('a_completer');
    expect(statusAfterEnd({ ...p, status: 'completee' }, new Date('2027-01-01T00:00'))).toBe('completee');
  });

  it('regroupe par client : une facture par presta, ou un récap par mois', () => {
    const contacts = [client('c1', 'Mensuel SA', { billing: 'mois' }), client('c2', 'Unitaire SRL', { billing: 'presta' })];
    const list = [
      presta({ id: 'a', contactId: 'c1', start: '2026-11-03T08:00' }),
      presta({ id: 'b', contactId: 'c1', start: '2026-11-20T08:00' }),
      presta({ id: 'c', contactId: 'c1', start: '2026-12-02T08:00' }),
      presta({ id: 'd', contactId: 'c2', start: '2026-11-05T08:00' }),
      presta({ id: 'e', contactId: 'c2', start: '2026-11-06T08:00' }),
      presta({ id: 'f', contactId: 'c1', start: '2026-11-07T08:00', status: 'facturee' }),
      presta({ id: 'g', contactId: undefined, start: '2026-11-07T08:00' }),
    ];
    const g = prestasToInvoice(list, contacts);
    expect(g.map((x) => [x.key, x.prestas.map((p) => p.id)])).toEqual([
      ['c1|mois|2026-11', ['a', 'b']], ['c2|presta|d', ['d']], ['c2|presta|e', ['e']], ['c1|mois|2026-12', ['c']],
    ]);
    expect(prestasToInvoice(list, contacts, '2026-12').map((x) => x.key)).toEqual(['c1|mois|2026-12']);
  });
});

describe('règles générales', () => {
  it('servent de défaut, la fiche du client garde la main', () => {
    const s = { presta: { perKm: 0.4, defaultRules: { rateMode: 'horaire' as const, hourlyRate: 50, roundMinutes: 15, travel: 'complet' as const, depotAddress: 'ignoré' } } };
    const sansRegle = effectiveRules({ prestaRules: undefined }, undefined, s);
    expect(sansRegle).toMatchObject({ rateMode: 'horaire', hourlyRate: 50, roundMinutes: 15, travel: 'complet' });
    expect(sansRegle.depotAddress).toBeUndefined();
    const arto = effectiveRules({ prestaRules: { travel: 'franchise', hourlyRate: 45 } }, undefined, s);
    expect(arto).toMatchObject({ rateMode: 'horaire', hourlyRate: 45, roundMinutes: 15, travel: 'franchise' });
    expect(effectiveRules({ prestaRules: { travel: 'franchise' } }, { rules: { hourlyRate: 60 } }, s).hourlyRate).toBe(60);
  });
});

import { freezeRules } from '../../src/prestations';
describe('tarifs figés à la validation', () => {
  it('les changements ultérieurs des paramètres ou du client ne changent plus le prix', () => {
    const s1 = { presta: { perKm: 0.4, defaultRules: { rateMode: 'forfait' as const, dayRate: 300, dayHours: 8, travel: 'complet' as const } } };
    const client = { prestaRules: { dayRate: 320 } };
    const frozen = freezeRules(client, s1, '2026-12-01T10:00:00.000Z');
    expect(frozen).toMatchObject({ dayRate: 320, dayHours: 8, travel: 'complet', perKm: 0.4, at: '2026-12-01T10:00:00.000Z' });
    const s2 = { presta: { perKm: 0.5, defaultRules: { rateMode: 'horaire' as const, hourlyRate: 60, travel: 'aucun' as const } } };
    const client2 = { prestaRules: { dayRate: 400 } };
    const r = effectiveRules(client2, { rules: undefined, frozen }, s2);
    expect(r).toMatchObject({ rateMode: 'forfait', dayRate: 320, travel: 'complet', perKm: 0.4 });
    // une modification faite sur la presta elle-même compte toujours
    expect(effectiveRules(client2, { rules: { dayRate: 350 }, frozen }, s2).dayRate).toBe(350);
    // sans figeage : les règles actuelles
    expect(effectiveRules(client2, { rules: undefined }, s2).dayRate).toBe(400);
  });
});
