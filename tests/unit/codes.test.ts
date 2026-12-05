import { describe, expect, it } from 'vitest';
import { articleCode, depotLetter, newArticleCode, nextArticleNumber, nextUnitCode, suggestCategoryLetter, unitSuffix } from '../../src/codegen';
import type { Category } from '../../src/types';

const cat = (id: string, name: string, letter?: string) => ({ id, name, letter, createdAt: '', updatedAt: '' }) as Category;

describe('codes du matériel F-S-0010', () => {
  it('lettres de catégorie proposées', () => {
    expect(suggestCategoryLetter('Son')).toBe('S');
    expect(suggestCategoryLetter('Vidéo')).toBe('V');
    expect(suggestCategoryLetter('Lumière')).toBe('L');
    expect(suggestCategoryLetter('Informatique')).toBe('IT');
    expect(suggestCategoryLetter('Rigging')).toBe('R');
    expect(suggestCategoryLetter('Scénographie', ['S', 'SC'])).toBe('SCE');
  });
  it('lettre du dépôt de base (sinon celle de la société, F par défaut)', () => {
    const s = { depots: [{ id: 'a', name: 'Liège', letter: 'F' }, { id: 'b', name: 'Namur', letter: 'N' }] };
    expect(depotLetter(s, 'b')).toBe('N');
    expect(depotLetter(s)).toBe('F');
    expect(depotLetter({ depots: [] })).toBe('F');
    expect(depotLetter({ codeLetter: 'G' })).toBe('G');
  });
  it('numéro unique, jamais réutilisé, toutes catégories confondues', () => {
    expect(nextArticleNumber([{ code: 'F-S-0010' }, { code: 'N-L-0051' }, { code: 'Ancien code' }, {}])).toBe(52);
    expect(articleCode('F', 'S', 7)).toBe('F-S-0007');
    const cats = [cat('c1', 'Son', 'S'), cat('c2', 'Vidéo')];
    const s = { depots: [{ id: 'a', name: 'Liège', letter: 'F' }, { id: 'b', name: 'Namur', letter: 'N' }] };
    expect(newArticleCode({ categoryId: 'c2', isKit: false, homeDepotId: 'b' }, s, cats, [{ code: 'F-S-0010' }])).toBe('N-V-0011');
    expect(newArticleCode({ categoryId: 'c1', isKit: true }, s, cats, [])).toBe('F-K-0001');
  });
  it('unités : 2 chiffres, puis hexadécimal au-delà de 99 sans retomber sur un code déjà pris', () => {
    expect(unitSuffix(3)).toBe('03');
    expect(unitSuffix(99)).toBe('99');
    expect(unitSuffix(100)).toBe('0A');
    expect(unitSuffix(101)).toBe('0B');
    expect(unitSuffix(255)).toBe('FF');
    const all = new Set(Array.from({ length: 255 }, (_, i) => unitSuffix(i + 1)));
    expect(all.size).toBe(255); // aucun doublon
    expect(nextUnitCode({ code: 'F-S-0010' }, [])).toBe('F-S-0010-01');
    expect(nextUnitCode({ code: 'F-S-0010' }, [{ barcode: 'F-S-0010-01', serial: 'X' }, { barcode: 'F-S-0010-04', serial: 'Y' }])).toBe('F-S-0010-05');
    const many = Array.from({ length: 99 }, (_, i) => ({ barcode: `F-S-0010-${unitSuffix(i + 1)}`, serial: '' }));
    expect(nextUnitCode({ code: 'F-S-0010' }, many)).toBe('F-S-0010-0A');
  });
});

describe('codes par propriétaire (1re lettre = propriétaire, 2e = catégorie)', () => {
  it('article : lettre du propriétaire de tout le stock, sinon la mienne ; unité : lettre de son propriétaire, rang commun', async () => {
    const { newArticleCode, nextUnitCode, ownerLetter } = await import('../../src/codegen');
    const s = { depots: [{ id: 'd1', name: 'Dépôt', letter: 'D' }], codeLetter: 'F', codeScheme: 'proprietaire' as const, owners: [{ id: 'paul', name: 'Paul Lambert', letter: 'P' }, { id: 'xx', name: 'Xavier' }] };
    const cats = [{ id: 'lum', name: 'Lumière', letter: 'L', createdAt: '', updatedAt: '' }];
    const all = [{ code: 'F-S-0041' }];
    expect(newArticleCode({ categoryId: 'lum', isKit: false, homeDepotId: 'd1' }, s, cats, all)).toBe('F-L-0042');
    expect(newArticleCode({ categoryId: 'lum', isKit: false, lots: [{ depotId: 'd1', ownerId: 'paul', qty: 4 }] }, s, cats, all)).toBe('P-L-0042');
    expect(newArticleCode({ categoryId: 'lum', isKit: false, lots: [{ depotId: 'd1', ownerId: 'paul', qty: 4 }, { depotId: 'd1', qty: 2 }] }, s, cats, all)).toBe('F-L-0042');
    // sans réglage : le dépôt, comme avant
    expect(newArticleCode({ categoryId: 'lum', isKit: false, homeDepotId: 'd1', lots: [{ depotId: 'd1', ownerId: 'paul', qty: 4 }] }, { ...s, codeScheme: undefined }, cats, all)).toBe('D-L-0042');
    expect(ownerLetter(s, 'xx')).toBe('X');
    const units = [{ barcode: 'F-L-0042-01', serial: 'SN1' }, { barcode: 'P-L-0042-02', serial: 'SN2' }];
    expect(nextUnitCode({ code: 'F-L-0042' }, units, 'P')).toBe('P-L-0042-03');
    expect(nextUnitCode({ code: 'F-L-0042' }, units)).toBe('F-L-0042-03');
  });
});
