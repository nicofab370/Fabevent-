import { describe, expect, it } from 'vitest';
import { matchLines, parseAmount, parseSupplierQuote } from '../../src/supplierQuote';
import type { Contact } from '../../src/types';

const contact = (id: string, company: string, over: Partial<Contact> = {}): Contact => ({ id, company, type: 'fournisseur', createdAt: '', updatedAt: '', ...over } as Contact);
const contacts = [contact('c1', 'Lumière Services SRL', { vatNumber: 'BE0456.789.123' }), contact('c2', 'Audio Pro'), contact('moi', 'FabEvent Démo SRL', { type: 'client' } as Partial<Contact>)];
const rows = (t: string) => t.trim().split('\n').map((l) => l.split(/\t| {2,}/));

describe('montants', () => {
  it('formats européens et anglais', () => {
    expect(parseAmount('1.234,50 €')).toBe(1234.5);
    expect(parseAmount('1 234,50')).toBe(1234.5);
    expect(parseAmount('€ 45,00')).toBe(45);
    expect(parseAmount('1,234.50')).toBe(1234.5);
    expect(parseAmount('45.5')).toBe(45.5);
    expect(parseAmount('1.500')).toBe(1500);
    expect(parseAmount('12')).toBe(12);
    expect(parseAmount('Lyre')).toBeNull();
    expect(parseAmount('SM58')).toBeNull();
  });
});

describe('devis fournisseur', () => {
  it('PDF classique : en-tête Qté / Désignation / PU / Total, fournisseur, période, référence, total HT', () => {
    const q = parseSupplierQuote(rows(`
Lumière Services SRL
Rue de l'Industrie 12, 4000 Liège — TVA BE 0456.789.123
DEVIS N° OF-2026-0142
Date du devis : 02/03/2026    Valable jusqu'au 02/04/2026
Client : FabEvent Démo SRL
Période de location : du 14/03/2026 au 16/03/2026
Qté	Désignation	Jours	PU HT	Total HT
4	Lyre Robe Robin 600 LEDWash	3 j	45,00	540,00
2	Console grandMA3 compact	3	120,00	720,00
1	Transport aller-retour		85,00	85,00
Sous-total HT			1.345,00
TVA 21%			282,45
Total TVAC			1.627,45`), contacts, { exclude: ['FabEvent Démo SRL'] });
    expect(q.supplierId).toBe('c1');
    expect(q.reference).toBe('OF-2026-0142');
    expect(q.start).toBe('2026-03-14T08:00');
    expect(q.end).toBe('2026-03-16T18:00');
    expect(q.totalHt).toBe(1345);
    expect(q.lines).toEqual([
      { qty: 4, name: 'Lyre Robe Robin 600 LEDWash', cost: 540, days: 3 },
      { qty: 2, name: 'Console grandMA3 compact', cost: 720, days: 3 },
      { qty: 1, name: 'Transport aller-retour', cost: 85 },
    ]);
  });

  it('sans en-tête : « 2 x Désignation … montant », texte collé avec espaces simples', () => {
    const q = parseSupplierQuote([
      ['Audio Pro'], ['Offre n° 5531'], ['Location du 3 avril 2026 à 9h00 au 5 avril 2026 à 18h00'],
      ['2 x Shure SM58 micro 12,00 24,00'], ['1 Table de mix Yamaha QL1 150,00 €'], ['Merci pour votre confiance'], ['Total HTVA 174,00'],
    ], contacts);
    expect(q.supplierId).toBe('c2');
    expect(q.reference).toBe('5531');
    expect(q.start).toBe('2026-04-03T09:00');
    expect(q.end).toBe('2026-04-05T18:00');
    expect(q.lines).toEqual([
      { qty: 2, name: 'Shure SM58 micro', cost: 24 },
      { qty: 1, name: 'Table de mix Yamaha QL1', cost: 150 },
    ]);
    expect(q.totalHt).toBe(174);
  });

  it('Excel / CSV : colonnes dans un autre ordre, référence article, fournisseur inconnu deviné', () => {
    const q = parseSupplierQuote([
      ['Sono Rent BV'], ['Offerte nr', 'Q-778'],
      ['Ref', 'Omschrijving', 'Aantal', 'Eenheidsprijs', 'Totaal'],
      ['LA-K2', 'L-Acoustics K2', '8', '210', '1680'],
      ['LA-KS28', 'L-Acoustics KS28 sub', '4', '150', ''],
    ], contacts);
    expect(q.supplierId).toBeUndefined();
    expect(q.supplierGuess).toBe('Sono Rent BV');
    expect(q.lines).toEqual([
      { qty: 8, name: 'L-Acoustics K2', cost: 1680, ref: 'LA-K2' },
      { qty: 4, name: 'L-Acoustics KS28 sub', cost: 600, ref: 'LA-KS28' },
    ]);
  });

  it('CSV sans nom de fournisseur : un mot d\'en-tête n\'est pas pris pour le fournisseur', () => {
    const q = parseSupplierQuote([['Désignation', 'Qté', 'Prix unitaire', 'Total'], ['Enceinte X12', '2', '80,00', '160,00'], ['', '', 'Total HT', '160,00']], contacts);
    expect(q.supplierGuess).toBeUndefined();
    expect(q.lines).toEqual([{ qty: 2, name: 'Enceinte X12', cost: 160 }]);
    expect(q.totalHt).toBe(160);
  });
  it('notre propre nom (client du devis) n\'est jamais pris pour le fournisseur', () => {
    const q = parseSupplierQuote([['FabEvent Démo SRL'], ['1 Lyre 10,00']], contacts, { exclude: ['FabEvent Démo SRL'] });
    expect(q.supplierId).toBeUndefined();
    expect(q.supplierGuess).toBeUndefined();
  });

  it('lignes du devis associées aux lignes de la sous-location (manque du projet)', () => {
    const existing = [{ name: 'Robe Robin 600 LEDWash' }, { name: 'grandMA3 compact' }, { name: 'Câble DMX 10 m' }];
    expect(matchLines([{ name: 'Console grandMA3 compact' }, { name: 'Lyre Robe Robin 600 LEDWash' }, { name: 'Transport' }], existing)).toEqual([1, 0, -1]);
  });
});
