import { describe, expect, it } from 'vitest';
import { unitsFromBulk } from '../../src/serialize';

const depots = [{ id: 'liege' }, { id: 'namur' }];

describe('Article en vrac passé au suivi par numéro de série', () => {
  it('une unité par pièce, codes à la suite du code article, réparties par dépôt', () => {
    const u = unitsFromBulk({ id: 'e1', code: 'F-S-0042', quantity: 5, stock: { namur: 2 } }, [], depots);
    expect(u.map((x) => x.barcode)).toEqual(['F-S-0042-01', 'F-S-0042-02', 'F-S-0042-03', 'F-S-0042-04', 'F-S-0042-05']);
    expect(u.map((x) => x.number)).toEqual([1, 2, 3, 4, 5]);
    expect(u.map((x) => x.depotId)).toEqual(['liege', 'liege', 'liege', 'namur', 'namur']);
    expect(u.every((x) => x.status === 'ok' && x.serial === x.barcode && x.equipmentId === 'e1')).toBe(true);
  });
  it('unités déjà connues : seulement les manquantes, numérotées à la suite', () => {
    const u = unitsFromBulk({ id: 'e1', code: 'A', quantity: 3 }, [{ number: 1, barcode: 'A-01', serial: 'SN1', status: 'ok' }], depots);
    expect(u.map((x) => [x.number, x.barcode])).toEqual([[2, 'A-02'], [3, 'A-03']]);
  });
  it('stock à 0 : rien à créer', () => {
    expect(unitsFromBulk({ id: 'e1', code: 'A', quantity: 0 }, [], depots)).toEqual([]);
  });
});
