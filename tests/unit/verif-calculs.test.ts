import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../../src/db';
import { balanceDue, creditedTTC, depositsToDeduct, invoicedTotal } from '../../src/invoicing';
import type { Doc } from '../../src/types';
import { buildUbl } from '../../src/ubl';
import { crewAmount, factorFor, lineTotal, vatOf } from '../../src/utils';

const now = '2026-11-20T10:00:00.000Z';
const d = (type: Doc['type'], number: string, snap: Partial<Doc['snapshot']>, extra: Partial<Doc> = {}): Doc => ({
  id: number, createdAt: now, updatedAt: now, projectId: 'p', type, number, version: 1, status: 'envoye',
  snapshot: {
    company: { name: 'FabEvent SRL', vatNumber: 'BE0123456789', country: 'BE', iban: 'BE68539007547034' },
    project: { number: 'P-1', name: 'Test', start: '', end: '', discount: 0 },
    subprojects: [], totalHT: 0, discountAmount: 0, vatRate: 21, vat: 0, totalTTC: 0, issuedAt: now, hidePrices: false, ...snap,
  },
  ...extra,
});

describe('reste à payer (un seul calcul partout)', () => {
  const inv = d('facture', 'F-1', { totalHT: 1000, vat: 210, totalTTC: 1210 }, { payments: [{ id: 'x', date: '2026-11-01', amount: 300 }] });
  const credit = d('avoir', 'AV-1', { totalHT: -100, vat: -21, totalTTC: -121, refNumber: 'F-1' });
  it('déduit les paiements et les avoirs émis sur la facture', () => {
    expect(creditedTTC('F-1', [inv, credit])).toBe(121);
    expect(balanceDue(inv, [inv, credit])).toBe(789);
  });
  it('sans avoir : total moins paiements', () => expect(balanceDue(inv)).toBe(910));
  it("déduit aussi les acomptes portés par la facture finale", () => {
    expect(balanceDue({ ...inv, payments: [], snapshot: { ...inv.snapshot, deposits: [{ number: 'F-0', ttc: 363 }] } })).toBe(847);
  });
});

describe('acomptes déduits de la facture finale', () => {
  const dep = d('acompte', 'F-0', { totalHT: 300, vat: 63, totalTTC: 363 });
  it('un acompte entier est déduit', () => expect(depositsToDeduct([dep])).toEqual([{ number: 'F-0', ttc: 363 }]));
  it('un avoir partiel ne réduit que sa part', () => {
    const av = d('avoir', 'AV-2', { totalHT: -100, vat: -21, totalTTC: -121, refNumber: 'F-0' });
    expect(depositsToDeduct([dep, av])).toEqual([{ number: 'F-0', ttc: 242 }]);
  });
  it('un avoir total annule l’acompte', () => {
    const av = d('avoir', 'AV-3', { totalHT: -300, vat: -63, totalTTC: -363, refNumber: 'F-0' });
    expect(depositsToDeduct([dep, av])).toEqual([]);
  });
  it('HT facturé : un acompte déduit et son avoir ne comptent pas deux fois', () => {
    const av = d('avoir', 'AV-2', { totalHT: -100, totalTTC: -121, refNumber: 'F-0' });
    const fin = d('facture', 'F-9', { totalHT: 2000, totalTTC: 2420, deposits: [{ number: 'F-0', ttc: 242 }] });
    expect(invoicedTotal([dep, av, fin])).toBe(2000);
    expect(invoicedTotal([dep, av])).toBe(200);
  });
});

describe('TVA par taux', () => {
  it('un seul taux : TVA sur le total', () => expect(vatOf(new Map([[21, 1000]]), 1000, 900, 21)).toEqual({ vat: 189, breakdown: undefined }));
  it('tout à 6 % : 6 % (et pas 21 %), indiqué sur le document', () => {
    expect(vatOf(new Map([[6, 1000]]), 1000, 1000, 21)).toEqual({ vat: 60, breakdown: [{ rate: 6, ht: 1000, vat: 60 }] });
  });
  it('plusieurs taux : remise au prorata, total HT exact', () => {
    const r = vatOf(new Map([[21, 700], [6, 300]]), 1000, 900, 21);
    expect(r.breakdown).toEqual([{ rate: 21, ht: 630, vat: 132.3 }, { rate: 6, ht: 270, vat: 16.2 }]);
    expect(r.vat).toBe(148.5);
    expect(r.breakdown!.reduce((a, x) => a + x.ht, 0)).toBe(900);
  });
  it('ignore un taux sans montant', () => expect(vatOf(new Map([[21, 500], [6, 0]]), 500, 500, 21).breakdown).toBeUndefined());
});

describe('Peppol : remise répartie par taux (EN 16931)', () => {
  it('lignes − remises = total HT, et la base de chaque taux concorde', () => {
    const doc = d('facture', 'F-5', {
      subprojects: [{ name: 'Salle', start: '', end: '', crew: [], vehicles: [], subtotal: 1000, equipment: [
        { name: 'Écran', qty: 1, unitPrice: 700, days: 1, factor: 1, discount: 0, total: 700 },
        { name: 'Livre', qty: 1, unitPrice: 300, days: 1, factor: 1, discount: 0, total: 300, vatRate: 6, unit: 'pièce' },
      ] }],
      totalHT: 900, discountAmount: 100, vatRate: 21, vat: 148.5, totalTTC: 1048.5,
      vatBreakdown: [{ rate: 21, ht: 630, vat: 132.3 }, { rate: 6, ht: 270, vat: 16.2 }],
    });
    const xml = buildUbl(doc);
    const amounts = [...xml.matchAll(/<cac:AllowanceCharge>[\s\S]*?<cbc:Amount currencyID="EUR">([\d.]+)<\/cbc:Amount>[\s\S]*?<cbc:Percent>(\d+)<\/cbc:Percent>/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(amounts).toEqual([[70, 21], [30, 6]]);
    expect(xml).toContain('<cbc:AllowanceTotalAmount currencyID="EUR">100.00</cbc:AllowanceTotalAmount>');
    expect(xml).toContain('<cbc:LineExtensionAmount currencyID="EUR">1000.00</cbc:LineExtensionAmount>');
    expect(xml).toContain('<cbc:TaxExclusiveAmount currencyID="EUR">900.00</cbc:TaxExclusiveAmount>');
  });
  it('poste à l’heure : quantité en heures, pas « 0 j »', () => {
    const doc = d('facture', 'F-6', {
      subprojects: [{ name: 'Salle', start: '', end: '', equipment: [], vehicles: [], subtotal: 240,
        crew: [{ function: 'Technicien', start: '', end: '', days: 0, rate: 40, total: 240, billable: true, unit: 'heure', hours: 6 }] }],
      totalHT: 240, vat: 50.4, totalTTC: 290.4,
    });
    const xml = buildUbl(doc);
    expect(xml).toContain('Technicien (6 h)');
    expect(xml).toContain('<cbc:InvoicedQuantity unitCode="C62">6</cbc:InvoicedQuantity>');
    expect(xml).not.toContain('0 j');
  });
});

describe('montants de base', () => {
  const s = { ...defaultSettings, factors: [1, 1.5, 2], factorExtraPerDay: 0.5 };
  it('coefficient de durée, au-delà de la grille', () => {
    expect(factorFor(1, s)).toBe(1);
    expect(factorFor(3, s)).toBe(2);
    expect(factorFor(5, s)).toBe(3);
  });
  it('ligne : quantité × prix × coefficient × (1 − remise)', () => {
    expect(lineTotal({ qty: 2, unitPrice: 100, discount: 10, factor: undefined }, 2, s)).toBe(270);
    expect(lineTotal({ qty: 3, unitPrice: 5, discount: 0, factor: undefined }, 4, s, true)).toBe(15);
  });
  it('poste à l’heure : heures sup. au-delà du seuil, même si le seuil vaut 0 (pris à 10 h)', () => {
    const c = { start: '2026-12-10T08:00', end: '2026-12-10T20:00', rate: 40, rateUnit: 'heure' as const };
    expect(crewAmount(c, { overtimeAfter: 10, overtimeRate: 50 }).billed).toBe(10 * 40 + 2 * 60);
    expect(crewAmount(c, { overtimeAfter: 0, overtimeRate: 50 }).billed).toBe(10 * 40 + 2 * 60);
  });
  it('poste dont la fin précède le début : rien de négatif', () => {
    const a = crewAmount({ start: '2026-12-10T20:00', end: '2026-12-10T08:00', rate: 40, rateUnit: 'heure' }, { overtimeAfter: 10, overtimeRate: 50 });
    expect(a.billed).toBe(0);
    expect(a.hours).toBe(0);
  });
});
