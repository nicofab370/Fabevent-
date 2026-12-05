import type { Category } from './types';

/*
 * Catégories en arbre, sans limite de profondeur : Son › Micro › Sans fil › Main…
 * Un article est rangé dans n'importe quelle catégorie ; filtrer sur une catégorie montre aussi
 * le matériel de toutes ses sous-catégories (à tous les niveaux).
 * Les doublons de nom au même endroit de l'arbre (plusieurs imports ou appareils) filtrent ensemble.
 */

type Cat = Pick<Category, 'id' | 'name' | 'parentId'> & { order?: number };

/** ordre choisi d'abord (catégories classées à la main), puis ordre alphabétique */
const byName = (a: Cat, b: Cat) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
const norm = (s: string) => s.trim().toLocaleLowerCase('fr').normalize('NFD').replace(/[̀-ͯ]/g, '');

/** catégories au-dessus de `c`, de la plus haute à son parent direct (parent disparu ou boucle : la chaîne s'arrête) */
export function ancestors<T extends Cat>(cats: T[], c: T): T[] {
  const out: T[] = [];
  const seen = new Set([c.id]);
  let p = c.parentId ? cats.find((x) => x.id === c.parentId) : undefined;
  while (p && !seen.has(p.id)) {
    out.unshift(p);
    seen.add(p.id);
    p = p.parentId ? cats.find((x) => x.id === p!.parentId) : undefined;
  }
  return out;
}
/** parent réel (une catégorie dont le parent a disparu, ou prise dans une boucle, est une catégorie principale) */
const parentOf = <T extends Cat>(cats: T[], c: T): T | undefined => ancestors(cats, c).slice(-1)[0];
/** chemin de noms normalisés : « son/micro » (sert à fusionner les doublons) */
const pathKey = (cats: Cat[], c: Cat) => [...ancestors(cats, c), c].map((x) => norm(x.name)).join('/');

/** catégorie principale de la catégorie `id` (elle-même si elle est principale) */
export const topCategory = <T extends Cat>(cats: T[], id?: string): T | undefined => {
  const c = id ? cats.find((x) => x.id === id) : undefined;
  return c ? ancestors(cats, c)[0] || c : undefined;
};
/** profondeur : 0 pour une catégorie principale */
/** garde une seule catégorie par chemin (doublons après plusieurs imports ou appareils) */
const uniqByPath = <T extends Cat>(cats: T[], l: T[]): T[] => { const seen = new Set<string>(); return l.filter((c) => { const k = pathKey(cats, c); return !seen.has(k) && !!seen.add(k); }); };

export const mainCategories = <T extends Cat>(cats: T[], dedupe = false): T[] => { const l = cats.filter((c) => !parentOf(cats, c)).sort(byName); return dedupe ? uniqByPath(cats, l) : l; };

/**
 * Sous-catégories directes de `parentId`. Avec `dedupe` : celles de toutes les catégories au même chemin
 * (deux « Son » importés montrent leurs sous-catégories ensemble, une seule par nom).
 */
export const subCategories = <T extends Cat>(cats: T[], parentId: string, dedupe = false): T[] => {
  const par = cats.find((c) => c.id === parentId);
  if (!par) return [];
  const key = dedupe ? pathKey(cats, par) : '';
  const l = cats.filter((c) => { const p = parentOf(cats, c); return !!p && (dedupe ? pathKey(cats, p) === key : p.id === parentId); }).sort(byName);
  return dedupe ? uniqByPath(cats, l) : l;
};

/** toutes les catégories sous `id`, à tous les niveaux */
export function descendants<T extends Cat>(cats: T[], id: string): T[] {
  return cats.filter((c) => c.id !== id && ancestors(cats, c).some((a) => a.id === id));
}

/** liste ordonnée (parcours de l'arbre) : chaque catégorie suivie de ses sous-catégories, avec sa profondeur */
export function categoryTree<T extends Cat>(cats: T[], dedupe = false): { cat: T; sub: boolean; depth: number; label: string }[] {
  const out: { cat: T; sub: boolean; depth: number; label: string }[] = [];
  const walk = (c: T, depth: number, label: string) => {
    out.push({ cat: c, sub: depth > 0, depth, label });
    for (const s of subCategories(cats, c.id, dedupe)) walk(s, depth + 1, `${label} › ${s.name}`);
  };
  for (const m of mainCategories(cats, dedupe)) walk(m, 0, m.name);
  return out;
}

/** « Son › Micro › Sans fil » (ou « Son ») */
export function categoryLabel(cats: Cat[], id?: string): string {
  const c = id ? cats.find((x) => x.id === id) : undefined;
  if (!c) return '';
  return [...ancestors(cats, c), c].map((x) => x.name).join(' › ');
}

/**
 * L'article (catégorie categoryId) entre-t-il dans le filtre ? Une catégorie inclut toutes ses sous-catégories.
 * Sans `strict`, une catégorie au même chemin (doublon de nom) compte comme la même.
 */
export function inCategory(cats: Cat[], categoryId: string | undefined, filter: string, strict = false): boolean {
  if (!filter) return true;
  if (categoryId === filter) return true;
  const c = categoryId ? cats.find((x) => x.id === categoryId) : undefined;
  if (filter === NO_CATEGORY) return !c;
  if (!c) return false;
  const chain = [...ancestors(cats, c), c];
  if (chain.some((x) => x.id === filter)) return true;
  if (strict) return false;
  const f = cats.find((x) => x.id === filter);
  if (!f) return false;
  const fk = pathKey(cats, f);
  return chain.some((x) => pathKey(cats, x) === fk);
}

/** filtre « sans catégorie » (ou catégorie supprimée) */
export const NO_CATEGORY = '__sans';

/** voisines de la catégorie (même catégorie au-dessus), dans l'ordre affiché */
export const siblings = <T extends Cat>(cats: T[], c: T): T[] => (c.parentId && cats.some((x) => x.id === c.parentId) ? subCategories(cats, c.parentId) : mainCategories(cats));

/** nouvel ordre des voisines après avoir monté (-1) ou descendu (+1) la catégorie `id` : [id, order][] à enregistrer */
export function moveCategory<T extends Cat>(cats: T[], id: string, dir: -1 | 1): [string, number][] {
  const c = cats.find((x) => x.id === id);
  if (!c) return [];
  const list = siblings(cats, c);
  const i = list.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return [];
  [list[i], list[j]] = [list[j], list[i]];
  return list.map((x, k) => [x.id, k]);
}
