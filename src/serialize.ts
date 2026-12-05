import { nextUnitCode } from './codegen';
import { lotsOf } from './lots';
import type { Equipment, SerialUnit } from './types';

type NewUnit = Pick<SerialUnit, 'equipmentId' | 'number' | 'serial' | 'barcode' | 'status' | 'depotId' | 'ownerId'>;

/**
 * Article en vrac passé « suivi par numéro de série » : une unité par pièce du stock en vrac,
 * réparties par dépôt comme le stock (le 1er dépôt reçoit le reste), numérotées à la suite des
 * unités déjà connues, avec le code de l'article + numéro (F-S-0042-01…) comme code et n° de série
 * provisoire (à remplacer par le vrai numéro sur la fiche de l'unité).
 */
export function unitsFromBulk(
  e: Pick<Equipment, 'id' | 'code' | 'quantity' | 'stock' | 'lots'>,
  existing: Pick<SerialUnit, 'number' | 'barcode' | 'serial' | 'status'>[],
  depots: { id: string }[],
  /** codes par propriétaire : 1re lettre de l'unité selon son propriétaire (sinon celle de l'article) */
  leadOf?: (ownerId?: string) => string | undefined,
): NewUnit[] {
  const inService = existing.filter((u) => u.status === 'ok').length;
  const missing = Math.max(0, Math.round(e.quantity || 0) - inService);
  if (!missing) return [];
  // une place par pièce : dépôt et propriétaire de son lot
  const slots = lotsOf(e, depots.length ? depots : [{ id: 'main' }]).flatMap((l) => Array.from({ length: l.qty }, () => l));
  const made: NewUnit[] = [];
  let num = existing.reduce((m, u) => Math.max(m, u.number || 0), 0);
  for (let i = 0; i < missing; i++) {
    const slot = slots[inService + i];
    const code = nextUnitCode(e, [...existing, ...made], leadOf?.(slot?.ownerId));
    made.push({ equipmentId: e.id, number: ++num, serial: code, barcode: code, status: 'ok', depotId: slot?.depotId === 'main' ? depots[0]?.id : slot?.depotId || depots[0]?.id, ownerId: slot?.ownerId });
  }
  return made;
}
