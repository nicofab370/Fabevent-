import { describe, expect, it } from 'vitest';
import { buildPortal } from '../../src/ownerPortal';
import type { Equipment, EquipmentLine, Subproject } from '../../src/types';

const depots = [{ id: 'home', name: 'Chez moi' }, { id: 'b', name: 'Dépôt B' }];
const owners = [{ id: 'paul', name: 'Paul', token: 'x'.repeat(24) }];
const par = { id: 'par', name: 'PAR LED', quantity: 14, stock: { b: 10 }, lots: [{ depotId: 'b', qty: 4 }, { depotId: 'b', ownerId: 'paul', qty: 6 }], isKit: false, kitItems: [], dailyPrice: 10 } as unknown as Equipment;
const sub = (id: string, start: string, end: string) => ({ id, projectId: 'p', name: id, start, end, status: 'confirme' }) as unknown as Subproject;
const line = (subprojectId: string, qty: number) => ({ id: subprojectId + qty, subprojectId, projectId: 'p', equipmentId: 'par', qty, unitPrice: 10, discount: 0, order: 0 }) as unknown as EquipmentLine;

describe('Lien du propriétaire : fiche publiée', () => {
  it('son matériel, et seulement ce que mes projets prennent au-delà de mon stock, à venir', () => {
    const p = buildPortal(owners[0], { owners, depots, company: { name: 'Fab' } } as never, [par], [],
      [line('s1', 6), line('s2', 11), line('old', 14)],
      [sub('s1', '2027-01-01T08:00', '2027-01-02T08:00'), sub('s2', '2027-02-01T08:00', '2027-02-02T08:00'), sub('old', '2020-01-01T08:00', '2020-01-02T08:00')], new Date('2026-12-01'));
    expect(p.gear).toEqual([{ id: 'par', name: 'PAR LED', qty: 6 }]);
    // 6 pris : 8 à moi suffisent ; 11 pris : 3 à Paul ; projet passé : rien
    expect(p.busy).toEqual([{ equipmentId: 'par', start: '2027-02-01T08:00', end: '2027-02-02T08:00', qty: 3 }]);
    expect(JSON.stringify(p)).not.toContain('"p"');
  });
});
