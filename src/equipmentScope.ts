import { stockLots } from './lots';
import type { Equipment, EquipmentOwner, SerialUnit } from './types';
import { isVirtualKit } from './utils';

/*
 * Choix de matériel : regrouper la liste par propriétaire ou par dépôt, et ne garder que le matériel
 * d'un propriétaire ou d'un dépôt. Un article réparti sur plusieurs dépôts / propriétaires est rangé
 * sous celui qui en a le plus (le filtre, lui, le garde dès qu'il en a une pièce).
 */

export type GroupBy = '' | 'proprietaire' | 'depot';
export interface ScopeCtx { units: SerialUnit[]; depots: { id: string; name: string }[]; owners: EquipmentOwner[] }
export interface EquipmentGroup<T> { key: string; label: string; items: T[] }

/** 'moi' = mon matériel */
export const ME = 'moi';
const NONE = '__sans';

const lotsOf = (e: Equipment, c: ScopeCtx) => (isVirtualKit(e) || e.accessoryOnly ? [] : stockLots(e, c.units, c.depots).filter((l) => l.qty > 0));

/** quantités par propriétaire ('moi') ou par dépôt */
function split(e: Equipment, by: Exclude<GroupBy, ''>, c: ScopeCtx): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lotsOf(e, c)) {
    const k = by === 'proprietaire' ? l.ownerId || ME : l.depotId;
    m.set(k, (m.get(k) || 0) + l.qty);
  }
  return m;
}

/** l'article a-t-il du stock chez ce propriétaire ('moi' = moi) ? '' = tous */
export function ownedBy(e: Equipment, owner: string, c: ScopeCtx): boolean {
  return !owner || (split(e, 'proprietaire', c).get(owner) || 0) > 0;
}

/** groupe principal de l'article : le propriétaire / dépôt qui en a le plus */
export function groupKey(e: Equipment, by: Exclude<GroupBy, ''>, c: ScopeCtx): string {
  if (isVirtualKit(e)) return 'kits';
  const m = split(e, by, c);
  // à égalité, l'ordre des Paramètres décide (mon matériel, puis dépôt principal d'abord)
  const order = by === 'depot' ? c.depots.map((d) => d.id) : [ME, ...c.owners.map((o) => o.id)];
  const rank = (k: string) => { const i = order.indexOf(k); return i < 0 ? order.length : i; };
  let best = '', n = 0;
  for (const [k, q] of [...m].sort((a, b) => rank(a[0]) - rank(b[0]))) if (q > n) { best = k; n = q; }
  if (best) return best;
  if (by === 'depot') return e.homeDepotId && c.depots.some((d) => d.id === e.homeDepotId) ? e.homeDepotId : c.depots[0]?.id || NONE;
  return NONE;
}

/** liste rangée en groupes, dans l'ordre des Paramètres (mon matériel d'abord) ; `by` vide = un seul groupe */
export function groupEquipment<T extends Equipment>(list: T[], by: GroupBy, c: ScopeCtx): EquipmentGroup<T>[] {
  if (!by) return [{ key: '', label: '', items: list }];
  const order = by === 'proprietaire'
    ? [{ id: ME, name: 'Mon matériel' }, ...c.owners.map((o) => ({ id: o.id, name: `Matériel de ${o.name}` }))]
    : c.depots.map((d) => ({ id: d.id, name: /^d[ée]p[ôo]t\b/i.test(d.name) ? d.name : `Dépôt ${d.name}` }));
  const all = [...order, { id: 'kits', name: 'Kits' }, { id: NONE, name: 'Sans stock' }];
  const m = new Map<string, T[]>();
  for (const e of list) { const k = groupKey(e, by, c); m.set(k, [...(m.get(k) || []), e]); }
  return all.filter((g) => m.has(g.id)).map((g) => ({ key: g.id, label: g.name, items: m.get(g.id)! }));
}

/** petit texte « où / à qui » à afficher sur la ligne d'un article (ex. « Dépôt Gand 4, Liège 2 ») */
export function scopeText(e: Equipment, by: Exclude<GroupBy, ''>, c: ScopeCtx): string {
  const m = split(e, by, c);
  if (m.size < 2) return '';
  const name = (k: string) => (by === 'depot' ? c.depots.find((d) => d.id === k)?.name : k === ME ? 'moi' : c.owners.find((o) => o.id === k)?.name) || '?';
  return [...m].map(([k, q]) => `${name(k)} ${q}`).join(', ');
}
