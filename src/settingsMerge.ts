/*
 * Fusion des paramètres (une seule fiche « main » partagée par tous les appareils).
 * Avant : la fiche entière voyageait d'un bloc et la plus récente gagnait. Un appareil resté avec une vieille copie
 * (téléphone en veille, page Paramètres ouverte depuis longtemps, numéro de facture pris hors ligne…) renvoyait
 * alors toute sa copie et effaçait ce qui avait été réglé ailleurs entre-temps (ex. les règles générales des prestas).
 * Maintenant on fusionne champ par champ à partir de la dernière version commune (`base`) :
 * ce que j'ai changé est gardé, ce que l'autre côté a changé aussi.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Blob);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Fusion à trois : `base` = dernière version connue des deux côtés, `mine` = ma version, `theirs` = l'autre version.
 * Pour chaque champ : seul moi l'ai changé → le mien ; seul l'autre → le sien ; les deux → fusion des sous-champs
 * (objets), sinon le mien. Sans base connue : on garde l'union (le mien quand les deux existent), rien ne disparaît.
 */
export function merge3<T>(base: T | undefined, mine: T, theirs: T | undefined, depth = 0): T {
  if (theirs === undefined) return mine;
  if (!isObj(mine) || !isObj(theirs)) return (same(mine, base) ? theirs : mine) as T;
  const b = isObj(base) ? base : undefined;
  const out: Obj = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const m = mine[k], t = theirs[k], o = b?.[k];
    let v: unknown;
    if (same(m, t)) v = m;
    else if (b && same(m, o)) v = t; // je n'y ai pas touché
    else if (b && same(t, o)) v = m; // l'autre n'y a pas touché
    else if (m === undefined) v = b ? undefined : t; // supprimé chez moi (ou absent de ma vieille copie sans base)
    else if (t === undefined) v = b ? (same(m, o) ? undefined : m) : m;
    else if (isObj(m) && isObj(t) && depth < 3) v = merge3(o as Obj | undefined, m, t, depth + 1);
    else v = m;
    if (v !== undefined) out[k] = v;
  }
  // compteurs de numérotation : jamais en arrière
  if (depth === 0 && (isObj(mine.counters) || isObj(theirs.counters))) {
    const c: Record<string, number> = { ...(out.counters as Record<string, number> || {}) };
    for (const src of [mine.counters, theirs.counters]) if (isObj(src)) for (const [k, n] of Object.entries(src)) if (typeof n === 'number') c[k] = Math.max(c[k] ?? 0, n);
    out.counters = c;
  }
  return out as T;
}
