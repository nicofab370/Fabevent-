import { describe, expect, it } from 'vitest';
import { reassignLots, unitsToReassign } from '../../src/ownerAssign';
import type { SerialUnit } from '../../src/types';

describe('changer de propriétaire en une fois', () => {
  const lots = [{ depotId: 'liege', qty: 4 }, { depotId: 'namur', ownerId: 'paul', qty: 6 }, { depotId: 'namur', qty: 2 }];
  it('les pièces de Paul passent à Marc, sans changer de dépôt', () => {
    expect(reassignLots(lots, 'paul', 'marc')).toEqual([{ depotId: 'liege', qty: 4 }, { depotId: 'namur', ownerId: 'marc', qty: 6 }, { depotId: 'namur', qty: 2 }]);
  });
  it('mes pièces passent à Paul : fusionnées avec les siennes au même dépôt', () => {
    expect(reassignLots(lots, undefined, 'paul')).toEqual([{ depotId: 'liege', ownerId: 'paul', qty: 4 }, { depotId: 'namur', ownerId: 'paul', qty: 8 }]);
  });
  it('tout le stock revient à moi', () => {
    expect(reassignLots(lots, '*', undefined)).toEqual([{ depotId: 'liege', qty: 4 }, { depotId: 'namur', qty: 8 }]);
  });
  it('unités : seules celles du propriétaire d’origine changent', () => {
    const u = (id: string, ownerId?: string) => ({ id, ownerId } as SerialUnit);
    expect(unitsToReassign([u('a'), u('b', 'paul'), u('c', 'marc')], 'paul', 'marc').map((x) => x.id)).toEqual(['b']);
    expect(unitsToReassign([u('a'), u('b', 'paul'), u('c', 'marc')], '*', 'marc').map((x) => x.id)).toEqual(['a', 'b']);
  });
});
