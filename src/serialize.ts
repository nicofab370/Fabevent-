import { nextUnitCode } from './codegen';
import type { Equipment, SerialUnit } from './types';

type NewUnit = Pick<SerialUnit, 'equipmentId' | 'number' | 'serial' | 'barcode' | 'status' | 'depotId'>;

/**
 * Article en vrac passé « suivi par numéro de série » : une unité par pièce du stock en vrac,
 * réparties par dépôt comme le stock (le 1er dépôt reçoit le reste), numérotées à la suite des
 * unités déjà connues, avec le code de l'article + numéro (F-S-0042-01…) comme code et n° de série
 * provisoire (à remplacer par le vrai numéro sur la fiche de l'unité).
 */
export function unitsFromBulk(
  e: Pick<Equipment, 'id' | 'code' | 'quantity' | 'stock'>,
  existing: Pick<SerialUnit, 'number' | 'barcode' | 'serial' | 'status'>[],
  depots: { id: string }[],
): NewUnit[] {
  const inService = existing.filter((u) => u.status === 'ok').length;
  const missing = Math.max(0, Math.round(e.quantity || 0) - inService);
  if (!missing) return [];
  const per = depots.slice(1).map((d) => ({ id: d.id, n: Math.max(0, Math.round(e.stock?.[d.id] || 0)) }));
  const first = depots[0] ? [{ id: depots[0].id, n: Math.max(0, Math.round(e.quantity || 0) - per.reduce((a, x) => a + x.n, 0)) }] : [];
  const slots = [...first, ...per].flatMap((d) => Array.from({ length: d.n }, () => d.id));
  const made: NewUnit[] = [];
  let num = existing.reduce((m, u) => Math.max(m, u.number || 0), 0);
  for (let i = 0; i < missing; i++) {
    const code = nextUnitCode(e, [...existing, ...made]);
    made.push({ equipmentId: e.id, number: ++num, serial: code, barcode: code, status: 'ok', depotId: slots[inService + i] || depots[0]?.id });
  }
  return made;
}
