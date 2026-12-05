import type { Category, Equipment, SerialUnit, Settings } from './types';

/*
 * Codes du matériel : F-S-0010
 *   F    = lettre du dépôt de base de l'article (demandée à la création du dépôt),
 *          ou, au choix (Paramètres › Matériel), celle du propriétaire (la mienne, ou celle d'un propriétaire)
 *   S    = lettre de la catégorie (S son, V vidéo, L lumière, IT informatique, R rigging…) ; K pour un kit
 *   0010 = numéro unique de l'article (jamais réutilisé, toutes catégories confondues)
 * Unité sérialisée : le code de l'article + son numéro d'unité sur 2 caractères : F-S-0010-03.
 * Au-delà de 99 unités, on passe en hexadécimal : 0A, 0B… FF (sans jamais retomber sur 00-99), soit 255 unités.
 */

/** Lettres proposées pour les catégories courantes (modifiables dans Paramètres). */
const CATEGORY_HINTS: [RegExp, string][] = [
  [/^(son|audio|sono)/i, 'S'], [/^vid[eé]o/i, 'V'], [/^(lumi[eè]re|light|[eé]clairage)/i, 'L'],
  [/^(informatique|it\b|r[eé]seau)/i, 'IT'], [/^(rigging|structure|levage|truss)/i, 'R'], [/^(c[aâ]bl)/i, 'C'],
  [/^([eé]nergie|[eé]lectricit[eé]|alimentation)/i, 'E'], [/^(consommable)/i, 'CO'], [/^(kit|pack)/i, 'K'],
  [/^(sc[eè]ne|pratic)/i, 'SC'], [/^(mobilier|d[eé]co)/i, 'M'], [/^(transport|flight|case)/i, 'FC'],
];

export const cleanLetter = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);

/** Lettre proposée pour une nouvelle catégorie (évite celles déjà prises). */
export function suggestCategoryLetter(name: string, taken: string[] = []): string {
  const hit = CATEGORY_HINTS.find(([re]) => re.test(name.trim()))?.[1];
  if (hit && !taken.includes(hit)) return hit;
  const base = cleanLetter(name);
  for (const cand of [base.slice(0, 1), base.slice(0, 2), base.slice(0, 3)]) if (cand && !taken.includes(cand)) return cand;
  return base.slice(0, 3) || 'X';
}

/** Lettre d'un dépôt (sinon celle de la société, F par défaut). */
export function depotLetter(s: Pick<Settings, 'depots' | 'codeLetter'>, depotId?: string): string {
  const d = s.depots?.find((x) => x.id === depotId) || s.depots?.[0];
  return d?.letter || s.codeLetter || 'F';
}

type CodeSettings = Pick<Settings, 'depots' | 'codeLetter'> & Partial<Pick<Settings, 'owners' | 'codeScheme'>>;

/** lettre d'un propriétaire (absent = moi : la lettre de ma société, F par défaut) */
export function ownerLetter(s: CodeSettings, ownerId?: string): string {
  const o = ownerId ? s.owners?.find((x) => x.id === ownerId) : undefined;
  if (!o) return s.codeLetter || 'F';
  return o.letter || cleanLetter(o.name).slice(0, 1) || 'P';
}

/** propriétaire d'un article : celui de tout son stock s'il n'y en a qu'un (sinon moi) */
export function articleOwner(e: Pick<Equipment, 'lots'>): string | undefined {
  const ids = new Set((e.lots || []).filter((l) => l.qty > 0).map((l) => l.ownerId || ''));
  return ids.size === 1 ? [...ids][0] || undefined : undefined;
}

/** 1re lettre du code d'un article : son dépôt, ou son propriétaire selon le réglage */
export function leadLetter(s: CodeSettings, e: Pick<Equipment, 'homeDepotId' | 'lots'>): string {
  return s.codeScheme === 'proprietaire' ? ownerLetter(s, articleOwner(e)) : depotLetter(s, e.homeDepotId);
}

/** lettre d'une catégorie ; une sous-catégorie sans lettre propre prend celle de la plus proche au-dessus qui en a une */
export function categoryLetter(c?: Pick<Category, 'name' | 'letter' | 'parentId'>, cats: Pick<Category, 'id' | 'name' | 'letter' | 'parentId'>[] = [], depth = 0): string {
  if (c && !c.letter && c.parentId && depth < 20) {
    const p = cats.find((x) => x.id === c.parentId);
    if (p) return categoryLetter(p, cats, depth + 1);
  }
  return c?.letter || (c ? suggestCategoryLetter(c.name) : 'X');
}

const CODE_RE = /^[A-Z]{1,3}-[A-Z]{1,3}-(\d{4,})$/;

/** Prochain numéro d'article : le plus grand déjà utilisé + 1. */
export function nextArticleNumber(all: Pick<Equipment, 'code'>[]): number {
  let max = 0;
  for (const e of all) {
    const m = (e.code || '').match(CODE_RE);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return max + 1;
}

export function articleCode(depot: string, cat: string, n: number): string {
  return `${depot}-${cat}-${String(n).padStart(4, '0')}`;
}

/** Code proposé pour un nouvel article. */
export function newArticleCode(e: Pick<Equipment, 'categoryId' | 'isKit' | 'homeDepotId'> & Partial<Pick<Equipment, 'lots'>>, s: CodeSettings, cats: Category[], all: Pick<Equipment, 'code'>[]): string {
  const cat = e.isKit ? 'K' : categoryLetter(cats.find((c) => c.id === e.categoryId), cats);
  return articleCode(leadLetter(s, e), cat, nextArticleNumber(all));
}

/* ---------- unités ---------- */

/** Les 256 suffixes sur 2 caractères : 00-99 d'abord, puis ceux qui contiennent une lettre hexadécimale (0A, 0B… FF). */
const SUFFIXES: string[] = (() => {
  const all = Array.from({ length: 256 }, (_, i) => i.toString(16).toUpperCase().padStart(2, '0'));
  return [...all.filter((x) => /^\d\d$/.test(x)).sort(), ...all.filter((x) => /[A-F]/.test(x))];
})();

/** Suffixe de la n-ième unité (1 → « 01 », 99 → « 99 », 100 → « 0A », 255 → « FF »). */
export function unitSuffix(n: number): string {
  if (n >= 1 && n < SUFFIXES.length) return SUFFIXES[n];
  return n.toString(16).toUpperCase().padStart(3, '0'); // au-delà de 255 : 3 caractères
}
function suffixIndex(s: string): number {
  return SUFFIXES.indexOf(s.toUpperCase());
}

/**
 * Code de la prochaine unité d'un article : rang suivant le plus grand déjà attribué.
 * `lead` : 1re lettre propre à l'unité (codes par propriétaire : unité d'un autre propriétaire que l'article),
 * le rang reste compté sur toutes les unités de l'article, quelle que soit leur 1re lettre.
 */
export function nextUnitCode(e: Pick<Equipment, 'code'>, units: Pick<SerialUnit, 'barcode' | 'serial'>[], lead?: string): string {
  const base = e.code || 'X';
  const m = base.match(/^([A-Z]{1,3})-(.+)$/);
  const tail = m ? m[2] : base;
  const rank = (c: string): string | null => {
    if (m) { const x = c.match(/^[A-Z]{1,3}-(.+)$/); return x && x[1].startsWith(tail + '-') ? x[1].slice(tail.length + 1) : null; }
    return c.startsWith(base + '-') ? c.slice(base.length + 1) : null;
  };
  let max = 0;
  for (const u of units) {
    for (const c of [u.barcode, u.serial]) {
      const r = c ? rank(c) : null;
      if (r == null) continue;
      const i = suffixIndex(r);
      if (i > max) max = i;
      else if (i < 0 && /^[0-9A-F]{3}$/i.test(r)) max = Math.max(max, parseInt(r, 16));
    }
  }
  const head = m && lead ? `${lead}-${tail}` : base;
  return `${head}-${unitSuffix(Math.max(max, units.length) + 1)}`;
}
