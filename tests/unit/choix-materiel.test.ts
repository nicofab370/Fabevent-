import { describe, expect, it } from 'vitest';
import { ME, groupEquipment, groupKey, ownedBy, scopeText, type ScopeCtx } from '../../src/equipmentScope';
import type { Equipment, SerialUnit } from '../../src/types';

const eq = (id: string, p: Partial<Equipment> = {}) => ({ id, name: id, quantity: 0, dailyPrice: 0, isKit: false, kitItems: [], ...p }) as unknown as Equipment;
const ctx: ScopeCtx = {
  depots: [{ id: 'gand', name: 'Gand' }, { id: 'liege', name: 'Liège' }],
  owners: [{ id: 'jean', name: 'Jean' }],
  units: [
    { id: 'u1', equipmentId: 'lyre', serial: '1', status: 'ok', depotId: 'liege', ownerId: 'jean' },
    { id: 'u2', equipmentId: 'lyre', serial: '2', status: 'ok', depotId: 'liege', ownerId: 'jean' },
    { id: 'u3', equipmentId: 'lyre', serial: '3', status: 'ok', depotId: 'gand' },
  ] as SerialUnit[],
};
const micro = eq('micro', { quantity: 10, stock: { liege: 3 }, lots: [{ depotId: 'gand', qty: 7 }, { depotId: 'liege', ownerId: 'jean', qty: 3 }] });
const lyre = eq('lyre', { trackSerials: true });
const vide = eq('vide', { homeDepotId: 'liege' });
const kit = eq('kit', { isKit: true, kitItems: [{ equipmentId: 'micro', qty: 2 }] });

describe('choix de matériel : propriétaire / dépôt', () => {
  it('filtre par propriétaire (vrac et unités numérotées)', () => {
    expect(ownedBy(micro, ME, ctx)).toBe(true);
    expect(ownedBy(micro, 'jean', ctx)).toBe(true);
    expect(ownedBy(lyre, 'jean', ctx)).toBe(true);
    expect(ownedBy(vide, 'jean', ctx)).toBe(false);
    expect(ownedBy(vide, '', ctx)).toBe(true);
  });

  it('range un article sous le propriétaire / dépôt qui en a le plus', () => {
    expect(groupKey(micro, 'proprietaire', ctx)).toBe(ME);
    expect(groupKey(lyre, 'proprietaire', ctx)).toBe('jean');
    expect(groupKey(micro, 'depot', ctx)).toBe('gand');
    expect(groupKey(lyre, 'depot', ctx)).toBe('liege');
    expect(groupKey(vide, 'depot', ctx)).toBe('liege'); // dépôt d'attache
    expect(groupKey(kit, 'depot', ctx)).toBe('kits');
  });

  it('groupes dans l’ordre des Paramètres, mon matériel d’abord', () => {
    const g = groupEquipment([lyre, vide, micro, kit], 'proprietaire', ctx);
    expect(g.map((x) => x.label)).toEqual(['Mon matériel', 'Matériel de Jean', 'Kits', 'Sans stock']);
    expect(g[0].items.map((e) => e.id)).toEqual(['micro']);
    const d = groupEquipment([lyre, vide, micro], 'depot', ctx);
    expect(d.map((x) => [x.label, x.items.map((e) => e.id)])).toEqual([['Dépôt Gand', ['micro']], ['Dépôt Liège', ['lyre', 'vide']]]);
    expect(groupEquipment([micro], '', ctx)).toEqual([{ key: '', label: '', items: [micro] }]);
  });

  it('à égalité, l’ordre des Paramètres décide', () => {
    const units = [{ id: 'z', equipmentId: 'lyre', serial: '1', status: 'ok', depotId: 'liege' }, { id: 'a', equipmentId: 'lyre', serial: '2', status: 'ok', depotId: 'gand' }] as SerialUnit[];
    expect(groupKey(lyre, 'depot', { ...ctx, units })).toBe('gand');
    expect(groupKey(lyre, 'depot', { ...ctx, units: [...units].reverse() })).toBe('gand');
  });

  it('pas de « Dépôt Dépôt … »', () => {
    const c = { ...ctx, depots: [{ id: 'gand', name: 'Dépôt Gand' }] };
    expect(groupEquipment([micro], 'depot', c)[0].label).toBe('Dépôt Gand');
  });

  it('détail de la répartition', () => {
    expect(scopeText(micro, 'depot', ctx)).toBe('Gand 7, Liège 3');
    expect(scopeText(lyre, 'proprietaire', ctx)).toBe('Jean 2, moi 1');
    expect(scopeText(vide, 'depot', ctx)).toBe('');
  });
});
