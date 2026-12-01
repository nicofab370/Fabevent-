import { describe, expect, it } from 'vitest';
import { fetchPlan, fromLots, lotsOf, lotsText, ownedQty, unitLots } from '../../src/lots';

const depots = [{ id: 'home', name: 'Chez moi' }, { id: 'b', name: 'Dépôt B' }];

describe('Dépôts v2 : lots (lieu + propriétaire)', () => {
  it('sans lots : tout est à moi, réparti comme le stock par dépôt', () => {
    expect(lotsOf({ quantity: 10, stock: { b: 4 } }, depots)).toEqual([{ depotId: 'home', qty: 6 }, { depotId: 'b', qty: 4 }]);
  });
  it('lots → quantité et stock par dépôt', () => {
    const r = fromLots([{ depotId: 'home', qty: 8 }, { depotId: 'b', qty: 4 }, { depotId: 'b', ownerId: 'paul', qty: 6 }], depots);
    expect(r.quantity).toBe(18);
    expect(r.stock).toEqual({ b: 10 });
    expect(ownedQty(r.lots!, 'paul')).toBe(6);
    expect(fromLots([{ depotId: 'home', qty: 5 }], depots).lots).toBeUndefined();
  });
  it('stock corrigé ailleurs (inventaire, transfert) : les lots suivent, mon matériel retiré en premier', () => {
    const lots = [{ depotId: 'b', qty: 4 }, { depotId: 'b', ownerId: 'paul', qty: 6 }];
    // 3 de moins au dépôt B
    expect(lotsOf({ quantity: 7, stock: { b: 7 }, lots }, depots)).toEqual([{ depotId: 'b', qty: 1 }, { depotId: 'b', ownerId: 'paul', qty: 6 }]);
    // 6 de moins : mon lot vidé, puis celui du propriétaire
    expect(lotsOf({ quantity: 4, stock: { b: 4 }, lots }, depots)).toEqual([{ depotId: 'b', ownerId: 'paul', qty: 4 }]);
    // 2 de plus : ajoutés à mon lot
    expect(ownedQty(lotsOf({ quantity: 12, stock: { b: 12 }, lots }, depots))).toBe(6);
  });
  it('où aller chercher : chez moi d’abord, mon matériel avant celui du propriétaire', () => {
    const lots = [{ depotId: 'b', ownerId: 'paul', qty: 6 }, { depotId: 'b', qty: 4 }, { depotId: 'home', qty: 8 }];
    expect(fetchPlan(lots, 14, depots)).toEqual([{ depotId: 'home', qty: 8 }, { depotId: 'b', qty: 4 }, { depotId: 'b', ownerId: 'paul', qty: 2 }]);
    expect(fetchPlan(lots, 5, depots)).toEqual([{ depotId: 'home', qty: 5 }]);
  });
  it('matériel déjà regroupé chez moi pour le projet', () => {
    const lots = [{ depotId: 'home', qty: 2 }, { depotId: 'b', qty: 4 }];
    expect(fetchPlan(lots, 5, depots, 3)).toEqual([{ depotId: 'home', qty: 2 }, { depotId: 'home', qty: 3, regrouped: true }]);
  });
  it('unités sérialisées et texte', () => {
    const l = unitLots([{ depotId: 'home', status: 'ok' }, { depotId: 'b', ownerId: 'paul', status: 'ok' }, { depotId: 'b', status: 'hs' }], depots);
    expect(lotsText(l, depots, [{ id: 'paul', name: 'Paul' }])).toBe('1 Chez moi · 1 Dépôt B (dont 1 à Paul)');
  });
});
