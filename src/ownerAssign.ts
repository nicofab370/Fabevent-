import { db, getSettings } from './db';
import { fromLots, lotsOf, mergeLots } from './lots';
import type { Equipment, SerialUnit, StockLot } from './types';
import { save } from './utils';

/**
 * Changer de propriétaire en une fois (plusieurs articles) : les pièces de `from` passent à `to`.
 * `from` : un propriétaire, `undefined` = moi, '*' = tout le stock de l'article (moi et les propriétaires).
 * `to` : un propriétaire, `undefined` = moi. Le lieu (dépôt) de chaque pièce ne change pas.
 */
type OwnerFrom = string | undefined | '*';

const matches = (ownerId: string | undefined, from: OwnerFrom) => from === '*' || (ownerId || undefined) === (from || undefined);

/** lots après le changement de propriétaire (pur, testable) */
export function reassignLots(lots: StockLot[], from: OwnerFrom, to: string | undefined): StockLot[] {
  return mergeLots(lots.map((l) => (matches(l.ownerId, from) ? { ...l, ownerId: to || undefined } : { ...l })));
}

/** unités (sérialisé) concernées par le changement */
export const unitsToReassign = (units: SerialUnit[], from: OwnerFrom, to: string | undefined) =>
  units.filter((u) => matches(u.ownerId, from) && (u.ownerId || undefined) !== (to || undefined));

/** applique le changement aux articles choisis ; renvoie le nombre de pièces qui ont changé de propriétaire */
export async function reassignOwner(ids: string[], from: OwnerFrom, to: string | undefined): Promise<number> {
  const depots = (await getSettings()).depots?.length ? (await getSettings()).depots! : [{ id: 'main', name: 'Dépôt' }];
  let moved = 0;
  for (const id of ids) {
    const e = (await db.equipment.get(id)) as Equipment | undefined;
    if (!e) continue;
    if (e.trackSerials) {
      const units = unitsToReassign(await db.units.where('equipmentId').equals(id).toArray(), from, to);
      for (const u of units) { await save(db.units, { ...u, ownerId: to || undefined }); moved++; }
      continue;
    }
    const before = lotsOf(e, depots);
    const n = before.filter((l) => matches(l.ownerId, from) && (l.ownerId || undefined) !== (to || undefined)).reduce((a, l) => a + l.qty, 0);
    if (!n) continue;
    const r = fromLots(reassignLots(before, from, to), depots);
    await save(db.equipment, { ...e, quantity: r.quantity, stock: r.stock, lots: r.lots });
    moved += n;
  }
  return moved;
}

/** lots après le déplacement vers un dépôt : chaque propriétaire garde ses pièces (pur, testable) */
export function moveLots(lots: StockLot[], depotId: string): StockLot[] {
  return mergeLots(lots.map((l) => ({ ...l, depotId })));
}

/**
 * Déplacer tout le stock des articles choisis vers un dépôt (le propriétaire de chaque pièce ne change pas) ;
 * le dépôt devient aussi leur dépôt de base. Renvoie le nombre de pièces déplacées.
 */
export async function moveToDepot(ids: string[], depotId: string): Promise<number> {
  const s = await getSettings();
  const depots = s.depots?.length ? s.depots : [{ id: 'main', name: 'Dépôt' }];
  let moved = 0;
  for (const id of ids) {
    const e = (await db.equipment.get(id)) as Equipment | undefined;
    if (!e) continue;
    if (e.trackSerials) {
      const units = (await db.units.where('equipmentId').equals(id).toArray()).filter((u) => (u.depotId || depots[0].id) !== depotId);
      for (const u of units) { await save(db.units, { ...u, depotId }); if (u.status === 'ok') moved++; }
      if (e.homeDepotId !== depotId) await save(db.equipment, { ...e, homeDepotId: depotId });
      continue;
    }
    const before = lotsOf(e, depots);
    const n = before.filter((l) => l.depotId !== depotId).reduce((a, l) => a + l.qty, 0);
    if (!n && e.homeDepotId === depotId) continue;
    const r = fromLots(moveLots(before, depotId), depots);
    await save(db.equipment, { ...e, quantity: r.quantity, stock: r.stock, lots: r.lots, homeDepotId: depotId });
    moved += n;
  }
  return moved;
}
