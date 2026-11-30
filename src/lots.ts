import type { Equipment, EquipmentOwner, SerialUnit, StockLot } from './types';

/*
 * Dépôts v2 : le stock d'un article se lit en « lots » — combien, où (dépôt), à qui (moi ou un
 * propriétaire). La disponibilité est globale (tous dépôts confondus) ; le lieu sert à savoir où
 * aller chercher le matériel, le propriétaire à savoir ce qui n'est pas à moi.
 *
 * La vérité du lieu reste `quantity` + `stock` (dépôt principal = le reste) : tout ce qui déplace ou
 * corrige le stock par dépôt (inventaire, transfert) continue de marcher ; les lots y sont recalés
 * (en retirant d'abord mon matériel) pour garder qui possède quoi.
 */

type Depots = { id: string }[];
const ME = '';
const key = (l: Pick<StockLot, 'depotId' | 'ownerId'>) => `${l.depotId}|${l.ownerId || ME}`;

/** quantité par dépôt d'après `quantity` / `stock` (dépôt principal = le reste) */
export function depotTargets(e: Pick<Equipment, 'quantity' | 'stock'>, depots: Depots): Map<string, number> {
  const main = depots[0]?.id || 'main';
  const m = new Map<string, number>();
  let others = 0;
  for (const d of depots.slice(1)) { const n = Math.max(0, Math.round(e.stock?.[d.id] || 0)); m.set(d.id, n); others += n; }
  m.set(main, Math.max(0, Math.round(e.quantity || 0) - others));
  return m;
}

/** fusionne les lots identiques (même dépôt, même propriétaire) et retire les lots vides */
export function mergeLots(lots: StockLot[]): StockLot[] {
  const m = new Map<string, StockLot>();
  for (const l of lots) {
    const k = key(l);
    const x = m.get(k);
    if (x) x.qty += l.qty; else m.set(k, { depotId: l.depotId, ownerId: l.ownerId || undefined, qty: l.qty });
  }
  return [...m.values()].filter((l) => l.qty > 0);
}

/**
 * lots d'un article en vrac, recalés sur son stock par dépôt : un dépôt qui a plus que ses lots
 * reçoit la différence dans mon lot ; un dépôt qui a moins retire d'abord de mon lot, puis des
 * propriétaires. Un lot d'un dépôt supprimé compte au dépôt principal.
 */
export function lotsOf(e: Pick<Equipment, 'quantity' | 'stock' | 'lots'>, depots: Depots): StockLot[] {
  const main = depots[0]?.id || 'main';
  const known = new Set(depots.map((d) => d.id));
  const lots = mergeLots((e.lots || []).map((l) => ({ ...l, depotId: known.has(l.depotId) ? l.depotId : main })));
  const out: StockLot[] = [];
  const targets = depotTargets(e, depots);
  for (const depotId of (depots.length ? depots.map((d) => d.id) : [main])) {
    const target = targets.get(depotId) || 0;
    const here = lots.filter((l) => l.depotId === depotId).sort((a, b) => Number(!!a.ownerId) - Number(!!b.ownerId));
    let diff = target - here.reduce((a, l) => a + l.qty, 0);
    if (diff > 0) {
      const mine = here.find((l) => !l.ownerId);
      if (mine) mine.qty += diff; else here.unshift({ depotId, qty: diff });
      diff = 0;
    }
    for (const l of here) { if (diff >= 0) break; const take = Math.min(l.qty, -diff); l.qty -= take; diff += take; }
    out.push(...here.filter((l) => l.qty > 0));
  }
  return out;
}

/** quantité et stock par dépôt (secondaires) qui découlent des lots */
export function fromLots(lots: StockLot[], depots: Depots): { quantity: number; stock: Record<string, number> | undefined; lots: StockLot[] | undefined } {
  const merged = mergeLots(lots);
  const main = depots[0]?.id || 'main';
  const stock: Record<string, number> = {};
  for (const d of depots.slice(1)) { const n = merged.filter((l) => l.depotId === d.id).reduce((a, l) => a + l.qty, 0); if (n) stock[d.id] = n; }
  const quantity = merged.reduce((a, l) => a + l.qty, 0);
  // tout à moi, au dépôt principal : pas besoin de lots
  const plain = merged.every((l) => !l.ownerId && l.depotId === main);
  return { quantity, stock: Object.keys(stock).length ? stock : undefined, lots: plain ? undefined : merged };
}

/** lots d'un article sérialisé : ses unités en service, par dépôt et propriétaire */
export function unitLots(units: Pick<SerialUnit, 'depotId' | 'ownerId' | 'status'>[], depots: Depots): StockLot[] {
  const main = depots[0]?.id || 'main';
  const known = new Set(depots.map((d) => d.id));
  return mergeLots(units.filter((u) => u.status === 'ok').map((u) => ({ depotId: u.depotId && known.has(u.depotId) ? u.depotId : main, ownerId: u.ownerId, qty: 1 })));
}

/** lots de n'importe quel article (vrac ou sérialisé) */
export function stockLots(e: Equipment, units: SerialUnit[], depots: Depots): StockLot[] {
  return e.trackSerials ? unitLots(units.filter((u) => u.equipmentId === e.id), depots) : lotsOf(e, depots);
}

/** quantité appartenant à un propriétaire (`undefined` = moi) */
export const ownedQty = (lots: StockLot[], ownerId?: string) => lots.filter((l) => (l.ownerId || undefined) === (ownerId || undefined)).reduce((a, l) => a + l.qty, 0);

/**
 * où prendre `qty` pièces : d'abord au dépôt principal (chez moi), puis dans les autres dépôts dans
 * l'ordre des Paramètres ; dans chaque dépôt, mon matériel avant celui des propriétaires.
 * `regrouped` : pièces déjà ramenées au dépôt principal pour ce projet (prises en premier).
 */
export function fetchPlan(lots: StockLot[], qty: number, depots: Depots, regrouped = 0): (StockLot & { regrouped?: boolean })[] {
  const order = depots.length ? depots.map((d) => d.id) : ['main'];
  const sorted = [...lots].sort((a, b) => order.indexOf(a.depotId) - order.indexOf(b.depotId) || Number(!!a.ownerId) - Number(!!b.ownerId));
  const out: (StockLot & { regrouped?: boolean })[] = [];
  let left = qty;
  let reg = Math.min(regrouped, qty);
  for (const l of sorted) {
    if (left <= 0) break;
    let avail = l.qty;
    // déjà regroupé chez moi : pris en premier, compté comme au dépôt principal
    if (reg > 0 && l.depotId !== order[0]) {
      const r = Math.min(reg, avail);
      out.push({ ...l, depotId: order[0], qty: r, regrouped: true });
      reg -= r; left -= r; avail -= r;
    }
    const n = Math.min(avail, left);
    if (n > 0) { out.push({ ...l, qty: n }); left -= n; }
  }
  return out;
}

/** « 8 chez moi · 2 Dépôt B (dont 2 à Paul) » */
export function lotsText(lots: StockLot[], depots: { id: string; name: string }[], owners: EquipmentOwner[] = []): string {
  const order = depots.map((d) => d.id);
  const by = new Map<string, StockLot[]>();
  for (const l of lots) by.set(l.depotId, [...(by.get(l.depotId) || []), l]);
  return [...by.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([d, ls]) => {
    const n = ls.reduce((a, l) => a + l.qty, 0);
    const theirs = ls.filter((l) => l.ownerId).map((l) => `${l.qty} à ${owners.find((o) => o.id === l.ownerId)?.name || 'un propriétaire'}`);
    return `${n} ${depots.find((x) => x.id === d)?.name || 'dépôt principal'}${theirs.length ? ` (dont ${theirs.join(', ')})` : ''}`;
  }).join(' · ');
}
