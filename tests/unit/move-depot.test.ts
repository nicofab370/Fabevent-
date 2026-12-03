import { describe, expect, it } from 'vitest';
import { moveLots } from '../../src/ownerAssign';
import { fromLots, lotsOf } from '../../src/lots';

const depots = [{ id: 'liege', name: 'Liège' }, { id: 'namur', name: 'Namur' }];

describe('modification groupée : déplacer vers un dépôt', () => {
  it('tout le stock passe au dépôt choisi, chaque propriétaire garde ses pièces', () => {
    const e = { quantity: 10, stock: { namur: 3 }, lots: [{ depotId: 'liege', qty: 5 }, { depotId: 'liege', ownerId: 'paul', qty: 2 }, { depotId: 'namur', qty: 3 }] };
    const r = fromLots(moveLots(lotsOf(e, depots), 'namur'), depots);
    expect(r.quantity).toBe(10);
    expect(r.stock).toEqual({ namur: 10 });
    expect(r.lots).toEqual(expect.arrayContaining([{ depotId: 'namur', qty: 8 }, { depotId: 'namur', ownerId: 'paul', qty: 2 }]));
  });
  it('vers le dépôt principal, sans propriétaire : plus besoin de lots', () => {
    const e = { quantity: 4, stock: { namur: 4 } };
    const r = fromLots(moveLots(lotsOf(e, depots), 'liege'), depots);
    expect(r).toEqual({ quantity: 4, stock: undefined, lots: undefined });
  });
});
