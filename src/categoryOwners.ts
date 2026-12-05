import { db, getSettings } from './db';
import { reassignOwner } from './ownerAssign';
import type { Category, Equipment, EquipmentOwner } from './types';
import { patch, uid } from './utils';

/*
 * Catégories principales qui sont en fait des propriétaires (import Rentman : « MiiL › Lumière › Spot »,
 * « Fabri › Son › Console ») : le matériel de chacune passe au propriétaire choisi (ou à moi), et leurs
 * sous-catégories sont fusionnées par nom (MiiL › Son et Fabri › Son → Son, Spot réuni sous Lumière…).
 * Ensuite le filtre « Mon matériel / Matériel de MiiL » marche partout, et les catégories ne disent plus que ce que c'est.
 */

/** propriétaire choisi pour une catégorie principale : '' = rien (catégorie normale), 'moi', un id, ou 'nouveau' */
export type OwnerChoice = string;

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export interface OwnerCategoryPlan {
  /** catégories gardées dont le parent, la lettre ou le compte comptable changent */
  updates: { id: string; parentId?: string; letter?: string; ledger?: string }[];
  /** catégories retirées (fusionnées dans une autre, ou catégorie « propriétaire ») */
  removed: string[];
  /** catégorie retirée → catégorie qui la remplace (undefined = sans catégorie) */
  remap: Map<string, string | undefined>;
}

/**
 * Plan (pur) : `tops` = catégories principales à retirer ; leurs sous-catégories remontent d'un niveau
 * et se fusionnent avec une catégorie du même nom au même niveau (accents et majuscules ignorés).
 */
export function planOwnerCategories(cats: Category[], tops: string[]): OwnerCategoryPlan {
  const work = cats.map((c) => ({ ...c }));
  const topSet = new Set(tops);
  const removed = new Set<string>();
  const remap = new Map<string, string | undefined>();
  const changed = new Set<string>();
  const kids = (id: string) => work.filter((c) => c.parentId === id && !removed.has(c.id));

  const mergeChildren = (srcId: string, dst: string | undefined) => {
    for (const child of kids(srcId)) {
      const target = work.find((x) => x.id !== child.id && !removed.has(x.id) && !topSet.has(x.id) && (x.parentId || undefined) === dst && norm(x.name) === norm(child.name));
      if (target) {
        removed.add(child.id);
        remap.set(child.id, target.id);
        if (!target.letter && child.letter) { target.letter = child.letter; changed.add(target.id); }
        if (!target.ledger && child.ledger) { target.ledger = child.ledger; changed.add(target.id); }
        mergeChildren(child.id, target.id);
      } else {
        child.parentId = dst;
        changed.add(child.id);
      }
    }
  };
  for (const t of tops) {
    if (!work.some((c) => c.id === t)) continue;
    removed.add(t);
    remap.set(t, undefined);
    mergeChildren(t, undefined);
  }
  // chaînes de fusion (A → B, B → C) résolues
  const resolve = (id: string): string | undefined => { let cur: string | undefined = id; const seen = new Set<string>(); while (cur && remap.has(cur) && !seen.has(cur)) { seen.add(cur); cur = remap.get(cur); } return cur; };
  for (const k of remap.keys()) remap.set(k, resolve(k));
  return {
    updates: work.filter((c) => changed.has(c.id) && !removed.has(c.id)).map((c) => ({ id: c.id, parentId: c.parentId, letter: c.letter, ledger: c.ledger })),
    removed: [...removed],
    remap,
  };
}

/** catégorie principale d'origine d'un article (avant le plan) */
export function topOf(cats: Category[], id?: string): string | undefined {
  let c = id ? cats.find((x) => x.id === id) : undefined;
  const seen = new Set<string>();
  while (c?.parentId && !seen.has(c.id)) { seen.add(c.id); const p = cats.find((x) => x.id === c!.parentId); if (!p) break; c = p; }
  return c?.id;
}

/**
 * Applique : propriétaires (nouveaux créés), matériel réattribué, puis catégories fusionnées si `merge`.
 * Renvoie les propriétaires à jour (pour un brouillon de Paramètres ouvert) et le nombre d'articles concernés.
 */
export async function applyOwnerCategories(choices: Record<string, OwnerChoice>, merge: boolean): Promise<{ owners: EquipmentOwner[]; articles: number; pieces: number }> {
  const cats = await db.categories.toArray();
  const equipment = (await db.equipment.toArray()) as Equipment[];
  const s = await getSettings();
  const owners = [...(s.owners || [])];
  const ownerOf = new Map<string, string | undefined>();
  for (const [top, choice] of Object.entries(choices)) {
    if (!choice) continue;
    const c = cats.find((x) => x.id === top);
    if (!c) continue;
    if (choice === 'nouveau') {
      let o = owners.find((x) => norm(x.name) === norm(c.name));
      if (!o) { o = { id: uid(), name: c.name, ...(c.letter ? { letter: c.letter } : {}) }; owners.push(o); }
      ownerOf.set(top, o.id);
    } else ownerOf.set(top, choice === 'moi' ? undefined : choice);
  }
  if (owners.length !== (s.owners || []).length) await db.settings.put({ ...(await getSettings()), owners });

  let articles = 0, pieces = 0;
  for (const [top, ownerId] of ownerOf) {
    const ids = equipment.filter((e) => topOf(cats, e.categoryId) === top).map((e) => e.id);
    articles += ids.length;
    pieces += await reassignOwner(ids, '*', ownerId);
  }

  if (merge && ownerOf.size) {
    const plan = planOwnerCategories(cats, [...ownerOf.keys()]);
    await db.transaction('rw', db.categories, db.equipment, async () => {
      for (const e of equipment) if (e.categoryId && plan.remap.has(e.categoryId)) await patch(db.equipment, e.id, { categoryId: plan.remap.get(e.categoryId) });
      for (const u of plan.updates) await patch(db.categories, u.id, { parentId: u.parentId, letter: u.letter, ledger: u.ledger });
      for (const id of plan.removed) await db.categories.delete(id);
    });
  }
  return { owners, articles, pieces };
}
