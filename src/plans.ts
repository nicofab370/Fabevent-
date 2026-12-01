import type { Equipment, Shelf, ShelfPlace, StoragePlan } from './types';

/*
 * Plans des dépôts : chaque dépôt a un plan vu de dessus par étage du bâtiment (étagères, racks, zones au sol) ;
 * chaque étagère a une vue de face en niveaux (1 = en bas) et cases (1 = à gauche).
 * Un article à place fixe y est rangé ; son « emplacement » texte (étiquettes, listes) en découle.
 */

export const DEFAULT_PLAN = { width: 2000, height: 1200 };
export const SHELF_COLORS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#dc2626', '#0891b2', '#64748b'];

/** étagères dans l'ordre de passage : ordre choisi, sinon de haut en bas puis de gauche à droite (rangées) */
export function shelfRoute(plan: Pick<StoragePlan, 'shelves'>): Shelf[] {
  return [...plan.shelves].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || Math.round(a.y / 100) - Math.round(b.y / 100) || a.x - b.x || a.name.localeCompare(b.name, 'fr', { numeric: true }));
}

export const floorName = (p: Pick<StoragePlan, 'floor'>) => p.floor?.trim() || 'Rez-de-chaussée';
/** plans dans l'ordre : par dépôt (ordre d'apparition), puis par étage */
export function sortPlans<T extends Pick<StoragePlan, 'depotId' | 'floorOrder'>>(plans: T[]): T[] {
  const depots = [...new Set(plans.map((p) => p.depotId))];
  return [...plans].sort((a, b) => depots.indexOf(a.depotId) - depots.indexOf(b.depotId) || (a.floorOrder ?? 0) - (b.floorOrder ?? 0));
}
/** étages d'un dépôt, du plus bas au plus haut */
export const depotFloors = <T extends Pick<StoragePlan, 'depotId' | 'floorOrder'>>(plans: T[], depotId: string): T[] => sortPlans(plans.filter((p) => p.depotId === depotId));

/**
 * « S3 · niveau 2 · case 1 » (sans case ni niveau quand l'étagère n'en a qu'un) ;
 * `floor` : nom de l'étage en tête quand le dépôt en a plusieurs (« Mezzanine · S3 · niveau 2 »)
 */
export function placeLabel(shelf: Pick<Shelf, 'name' | 'levels' | 'cols'> | undefined, p: Pick<ShelfPlace, 'level' | 'col'>, floor?: string): string {
  if (!shelf) return '';
  const parts = floor ? [floor, shelf.name] : [shelf.name];
  if (shelf.levels > 1 && p.level) parts.push(`niveau ${p.level}`);
  if (shelf.cols > 1 && p.col) parts.push(`case ${p.col}`);
  return parts.join(' · ');
}

/**
 * texte d'emplacement d'une place : avec le nom de l'étage quand le dépôt a plusieurs étages et que cet
 * étage est nommé (le rez-de-chaussée d'origine, sans nom, garde des emplacements courts)
 */
export function placeText(plans: StoragePlan[], plan: StoragePlan, shelf: Shelf, p: Pick<ShelfPlace, 'level' | 'col'>): string {
  const multi = plans.filter((x) => x.depotId === plan.depotId).length > 1;
  return placeLabel(shelf, p, multi && plan.floor?.trim() ? plan.floor.trim() : undefined);
}

export function findShelf(plans: StoragePlan[], p?: ShelfPlace): { plan: StoragePlan; shelf: Shelf } | undefined {
  if (!p) return undefined;
  const plan = plans.find((x) => x.id === p.planId);
  const shelf = plan?.shelves.find((s) => s.id === p.shelfId);
  return plan && shelf ? { plan, shelf } : undefined;
}

/**
 * rang de passage d'une place (tri de la liste de sortie / d'inventaire) : plan, étagère dans
 * l'ordre de passage, puis case de gauche à droite et niveau de bas en haut ; sans place = à la fin
 */
export function placeRank(plans: StoragePlan[], p?: ShelfPlace): number {
  const f = findShelf(plans, p);
  if (!f) return Number.MAX_SAFE_INTEGER;
  const pi = sortPlans(plans).indexOf(f.plan);
  const si = shelfRoute(f.plan).indexOf(f.shelf);
  return ((pi * 1000 + si) * 100 + (p!.col || 0)) * 100 + (p!.level || 0);
}

/** articles rangés dans une étagère, par case « niveau:case » */
export function shelfContents(equipment: Equipment[], planId: string, shelfId: string): Map<string, Equipment[]> {
  const m = new Map<string, Equipment[]>();
  for (const e of equipment) {
    if (e.archived || e.place?.planId !== planId || e.place.shelfId !== shelfId) continue;
    const k = `${e.place.level || 1}:${e.place.col || 1}`;
    m.set(k, [...(m.get(k) || []), e]);
  }
  return m;
}

/** nouvelle étagère posée dans un coin libre du plan */
export function newShelf(plan: Pick<StoragePlan, 'shelves' | 'width' | 'height'>, id: string): Shelf {
  const n = plan.shelves.length;
  const w = 300, h = 60;
  const perRow = Math.max(1, Math.floor((plan.width - 100) / (w + 100)));
  return {
    id, name: `E${n + 1}`, w, h, levels: 4, cols: 3, color: SHELF_COLORS[n % SHELF_COLORS.length],
    x: 50 + (n % perRow) * (w + 100), y: Math.min(plan.height - h - 50, 80 + Math.floor(n / perRow) * 200),
  };
}

/** limite une étagère au plan, alignée sur 10 cm */
export function clampShelf(s: Shelf, plan: Pick<StoragePlan, 'width' | 'height'>): Shelf {
  const r = (v: number) => Math.round(v / 10) * 10;
  const w = Math.max(20, Math.min(plan.width, r(s.w))), h = Math.max(20, Math.min(plan.height, r(s.h)));
  return { ...s, w, h, x: Math.max(0, Math.min(plan.width - w, r(s.x))), y: Math.max(0, Math.min(plan.height - h, r(s.y))) };
}
