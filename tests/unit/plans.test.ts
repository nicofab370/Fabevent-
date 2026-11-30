import { describe, expect, it } from 'vitest';
import { clampShelf, depotFloors, placeLabel, placeRank, placeText, shelfContents, shelfRoute } from '../../src/plans';
import type { Equipment, Shelf, StoragePlan } from '../../src/types';

const S = (id: string, x: number, y: number, o: Partial<Shelf> = {}): Shelf => ({ id, name: id, x, y, w: 300, h: 60, levels: 4, cols: 3, ...o });
const plan: StoragePlan = { id: 'p', createdAt: '', updatedAt: '', depotId: 'd', width: 2000, height: 1200, shelves: [S('B', 600, 100), S('A', 100, 100), S('C', 100, 500)] };

describe('Plans des dépôts', () => {
  it('ordre de passage : rangée par rangée, de gauche à droite ; ordre choisi prioritaire', () => {
    expect(shelfRoute(plan).map((s) => s.id)).toEqual(['A', 'B', 'C']);
    expect(shelfRoute({ shelves: [...plan.shelves, S('Z', 1500, 900, { order: 0 })] }).map((s) => s.id)).toEqual(['Z', 'A', 'B', 'C']);
  });
  it('libellé de la place', () => {
    expect(placeLabel(S('S3', 0, 0), { level: 2, col: 1 })).toBe('S3 · niveau 2 · case 1');
    expect(placeLabel(S('Palette', 0, 0, { levels: 1, cols: 1 }), { level: 1, col: 1 })).toBe('Palette');
  });
  it('rang de passage : étagère, puis case, puis niveau ; sans place à la fin', () => {
    const r = (shelfId: string, level: number, col: number) => placeRank([plan], { planId: 'p', shelfId, level, col });
    expect(r('A', 4, 1) < r('A', 1, 2)).toBe(true);
    expect(r('A', 1, 3) < r('B', 1, 1)).toBe(true);
    expect(r('C', 1, 1) < placeRank([plan], undefined)).toBe(true);
  });
  it('contenu d’une étagère par case', () => {
    const eq = [{ id: '1', place: { planId: 'p', shelfId: 'A', level: 2, col: 1 } }, { id: '2', place: { planId: 'p', shelfId: 'B' } }, { id: '3', archived: true, place: { planId: 'p', shelfId: 'A', level: 2, col: 1 } }] as Equipment[];
    expect([...shelfContents(eq, 'p', 'A').entries()].map(([k, v]) => [k, v.map((e) => e.id)])).toEqual([['2:1', ['1']]]);
  });
  it('étagère gardée dans le plan, alignée sur 10 cm', () => {
    expect(clampShelf(S('A', 1903, -40, { w: 304 }), plan)).toMatchObject({ x: 1700, y: 0, w: 300 });
  });
});

describe('Plans : étages', () => {
  const rez = { ...plan, id: 'rez', floorOrder: 0 };
  const mez = { ...plan, id: 'mez', floor: 'Mezzanine', floorOrder: 1, shelves: [S('M1', 100, 100)] };
  it('libellé avec l’étage quand le dépôt en a plusieurs', () => {
    expect(placeText([rez], rez, rez.shelves[0], { level: 2, col: 1 })).toBe('B · niveau 2 · case 1');
    expect(placeText([mez, rez], mez, mez.shelves[0], { level: 2, col: 1 })).toBe('Mezzanine · M1 · niveau 2 · case 1');
    expect(placeText([mez, rez], rez, rez.shelves[1], { level: 1, col: 1 })).toBe('A · niveau 1 · case 1');
    expect(placeText([mez, { ...rez, floor: 'Rez' }], { ...rez, floor: 'Rez' }, rez.shelves[1], { level: 1, col: 1 })).toBe('Rez · A · niveau 1 · case 1');
  });
  it('ordre de passage : rez-de-chaussée avant la mezzanine', () => {
    expect(placeRank([mez, rez], { planId: 'rez', shelfId: 'C' }) < placeRank([mez, rez], { planId: 'mez', shelfId: 'M1' })).toBe(true);
    expect(depotFloors([mez, rez], 'd').map((p) => p.id)).toEqual(['rez', 'mez']);
  });
});
