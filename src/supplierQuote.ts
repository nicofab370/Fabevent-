import type { Contact } from './types';

/*
 * Lecture du devis d'un fournisseur (sous-location) : à partir des lignes brutes du fichier (PDF, Word,
 * Excel, CSV, texte — voir readFileRows), on retrouve le fournisseur parmi les contacts, la période,
 * la référence du devis, son total HT et les lignes de matériel (quantité, désignation, coût total HT).
 * Sans IA : en-têtes de colonnes quand il y en a, sinon la forme des lignes (« 2  Lyre … 45,00  90,00 »).
 * Tout est proposé dans un aperçu modifiable avant d'être appliqué.
 */

export interface QuoteLine { qty: number; name: string; cost: number; ref?: string; days?: number }
export interface ParsedQuote {
  lines: QuoteLine[];
  supplierId?: string;
  /** nom lu en tête du devis quand aucun contact ne correspond */
  supplierGuess?: string;
  start?: string;
  end?: string;
  reference?: string;
  totalHt?: number;
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const LETTERS = /\p{L}{2,}/u;

/** montant ou nombre écrit à l'européenne ou à l'anglaise : « 1.234,50 € », « 1 234,5 », « 45.00 », « EUR 12 » */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/[\s  ']/g, '').replace(/^(€|eur)/i, '').replace(/(€|eur|euros?|htva|ht)$/i, '');
  if (!/^-?[\d.,]*\d[\d.,]*$/.test(s)) return null;
  const neg = s.startsWith('-');
  s = s.replace('-', '');
  const c = (s.match(/,/g) || []).length, d = (s.match(/\./g) || []).length;
  if (c && d) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (c) s = c > 1 ? s.replace(/,/g, '') : s.replace(',', '.');
  else if (d > 1 || /^[1-9]\d{0,2}\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}
const isMoney = (raw: string) => /[.,]\d{1,2}\s*(€|eur)?$/i.test(raw.trim()) || /€|eur/i.test(raw);
const DAYS = /^(\d+(?:[.,]\d+)?)\s*(j|jr|jrs|jour|jours|d|day|days|dag|dagen)\.?$/i;
const SKIP = /^(sous[- ]?total|total|tva|btw|vat|montant|net (a|à) payer|a payer|à payer|acompte|iban|bic|banque|page|transport total|reste|solde|base|taux)\b/i;
const HEAD_QTY = /^(qt[ée]?|qte|quantit[ée]|qty|quantity|aantal|nombre|nb|q)\.?$/i;
const HEAD_NAME = /^(d[ée]signation|description|article|libell[ée]|produit|mat[ée]riel|omschrijving|item|nom|prestation)/i;
const HEAD_TOTAL = /^(total|montant|prix total|totaal|bedrag|amount|total ht|total htva|net)/i;
const HEAD_PRICE = /^(p\.?\s?u\.?|prix|prix unitaire|unit|eenheidsprijs|tarif|price)/i;
const HEAD_DAYS = /^(jours?|nb jours|days?|dagen|dur[ée]e|j\.?)$/i;
const HEAD_REF = /^(r[ée]f|r[ée]f[ée]rence|code|art\.?|article n|ref\.?)\b/i;

/** découpe une cellule qui contient encore « 2 x Lyre » ou « Lyre 45,00 90,00 » (texte collé, PDF serré) */
function explode(cells: string[]): string[] {
  const out: string[] = [];
  cells.forEach((c, i) => {
    let t = c.trim();
    if (!t) return;
    const head: string[] = [];
    const tail: string[] = [];
    if (i === 0 && LETTERS.test(t)) {
      const m = t.match(/^(\d{1,4})\s*[x×]?\s+(?=\p{L})/u);
      if (m) { head.push(m[1]); t = t.slice(m[0].length); }
    }
    if (LETTERS.test(t)) {
      for (;;) {
        const m = t.match(/\s+((?:€\s?)?-?\d[\d . ]*[.,]\d{1,2}\s?(?:€|eur)?|\d+(?:[.,]\d+)?\s?(?:j|jours?|days?)\.?|\d{1,4})$/i);
        if (!m || !LETTERS.test(t.slice(0, m.index))) break;
        // un nombre entier seul au bout du nom fait partie du nom (« Robin 600 ») sauf s'il est suivi de montants
        if (/^\d{1,4}$/.test(m[1]) && !tail.length) break;
        tail.unshift(m[1].trim());
        t = t.slice(0, m.index).trim();
      }
    }
    out.push(...head, t, ...tail);
  });
  return out.filter(Boolean);
}

type Cols = { qty?: number; name?: number; total?: number; price?: number; days?: number; ref?: number };

function headerCols(cells: string[]): Cols | null {
  const c: Cols = {};
  cells.forEach((x, i) => {
    const t = x.trim();
    if (c.qty == null && HEAD_QTY.test(t)) c.qty = i;
    else if (c.name == null && HEAD_NAME.test(t)) c.name = i;
    else if (HEAD_TOTAL.test(t)) c.total = i;
    else if (c.price == null && HEAD_PRICE.test(t)) c.price = i;
    else if (c.days == null && HEAD_DAYS.test(t)) c.days = i;
    else if (c.ref == null && HEAD_REF.test(t)) c.ref = i;
  });
  return c.name != null && (c.total != null || c.price != null || c.qty != null) ? c : null;
}

const isCode = (s: string) => /^[A-Z0-9][A-Z0-9\-_./]{2,}$/i.test(s) && /\d/.test(s) && !/[.,]\d{2}$/.test(s) && !/\s/.test(s);

function lineFromCols(cells: string[], c: Cols): QuoteLine | null {
  const name = (cells[c.name!] || '').trim();
  if (!LETTERS.test(name) || SKIP.test(fold(name))) return null;
  const qty = c.qty != null ? parseAmount(cells[c.qty] || '') : null;
  const days = c.days != null ? parseAmount((cells[c.days] || '').replace(/[a-z.]+$/i, '')) : null;
  const total = c.total != null ? parseAmount(cells[c.total] || '') : null;
  const price = c.price != null ? parseAmount(cells[c.price] || '') : null;
  if (qty == null && total == null && price == null) return null;
  const q = qty && qty > 0 ? qty : 1;
  const cost = total ?? (price != null ? price * q * (days || 1) : 0);
  const ref = c.ref != null ? (cells[c.ref] || '').trim() || undefined : undefined;
  return { qty: q, name, cost: round(cost), ...(ref ? { ref } : {}), ...(days ? { days } : {}) };
}

const round = (n: number) => Math.round(n * 100) / 100;

function lineFromShape(raw: string[]): QuoteLine | null {
  const cells = explode(raw);
  const textIdx = cells.findIndex((x) => LETTERS.test(x) && !DAYS.test(x) && !isCode(x) && parseAmount(x) == null);
  if (textIdx < 0) return null;
  const name = cells[textIdx];
  if (SKIP.test(fold(name)) || name.length < 3) return null;
  const before = cells.slice(0, textIdx);
  const after = cells.slice(textIdx + 1);
  let days: number | undefined;
  let ref: string | undefined;
  const nums: { v: number; money: boolean }[] = [];
  for (const x of after) {
    const d = x.match(DAYS);
    if (d) { days = parseAmount(d[1]) || undefined; continue; }
    if (/%$/.test(x.trim())) continue; // remise en % : le total de la ligne en tient compte
    const v = parseAmount(x);
    if (v != null) nums.push({ v, money: isMoney(x) });
    else if (isCode(x)) ref ??= x;
  }
  const lead = before.map((x) => (isCode(x) && parseAmount(x) == null ? (ref ??= x, null) : parseAmount(x))).filter((v): v is number => v != null);
  let qty = lead.length ? lead[lead.length - 1] : undefined;
  // « Désignation  Qté  PU  Total » : le premier nombre entier sans décimales est la quantité
  if (qty == null && nums.length >= 2 && !nums[0].money && Number.isInteger(nums[0].v) && nums[0].v > 0 && nums[0].v < 10000) qty = nums.shift()!.v;
  if (!nums.length) return qty != null && qty > 0 && Number.isInteger(qty) && before.length > 0 ? { qty, name, cost: 0, ...(ref ? { ref } : {}) } : null;
  // il faut au moins un montant (avec décimales ou €) pour une ligne sans quantité en tête
  if (qty == null && !nums.some((n) => n.money)) return null;
  const cost = nums[nums.length - 1].v;
  return { qty: qty && qty > 0 ? qty : 1, name, cost: round(cost), ...(ref ? { ref } : {}), ...(days ? { days } : {}) };
}

/* --- dates --- */
const MONTHS = ['janv', 'fevr', 'mars', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'dec'];
const MONTHS_ALT: Record<string, number> = { jan: 1, feb: 2, febr: 2, mar: 3, maart: 3, apr: 4, april: 4, may: 5, mei: 5, jun: 6, juni: 6, jul: 7, juli: 7, aug: 8, augustus: 8, sep: 9, okt: 10, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');

function datesIn(text: string): string[] {
  const out: { i: number; v: string }[] = [];
  const time = '(?:\\s*(?:à|a|om|at|-)?\\s*(\\d{1,2})[:hu](\\d{2}))?';
  const num = new RegExp(`\\b(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{2,4})\\b${time}`, 'g');
  const iso = new RegExp(`\\b(\\d{4})-(\\d{2})-(\\d{2})(?:[T ](\\d{2}):(\\d{2}))?`, 'g');
  const words = new RegExp(`\\b(\\d{1,2})(?:er)?\\s+([a-zéû]{3,9})\\.?\\s+(\\d{4})\\b${time}`, 'gi');
  const push = (i: number, y: number, m: number, d: number, hh?: string, mm?: string) => {
    if (y < 100) y += 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return;
    out.push({ i, v: `${y}-${pad(m)}-${pad(d)}T${hh != null ? pad(+hh) + ':' + mm : ''}` });
  };
  for (const m of text.matchAll(iso)) push(m.index!, +m[1], +m[2], +m[3], m[4], m[5]);
  for (const m of text.matchAll(num)) push(m.index!, +m[3], +m[2], +m[1], m[4], m[5]);
  for (const m of text.matchAll(words)) {
    const w = fold(m[2]).replace(/\.$/, '');
    const mo = MONTHS.findIndex((x) => w.startsWith(x)) + 1 || MONTHS_ALT[w] || MONTHS_ALT[w.slice(0, 3)];
    if (mo) push(m.index!, +m[3], mo, +m[1], m[4], m[5]);
  }
  return out.sort((a, b) => a.i - b.i).map((x) => x.v);
}
const PERIOD = /(p[ée]riode|location|du\b|au\b|jusqu|livraison|enl[eè]vement|retour|d[ée]part|montage|d[ée]montage|from|until|van\b|tot\b|huurperiode|levering|event|[ée]v[ée]nement|dates?\s+d)/i;
const NOT_PERIOD = /(validit|valable|[ée]ch[ée]ance|date du devis|date d'[ée]mission|[ée]mis le|date de facture|datum offerte|offertedatum|expir|g[ée]n[ée]r[ée]|imprim)/i;

/* --- fournisseur --- */
function findSupplier(text: string, contacts: Contact[], exclude: string[]): string | undefined {
  const t = ' ' + fold(text).replace(/[^a-z0-9]+/g, ' ') + ' ';
  const compact = fold(text).replace(/[^a-z0-9]/g, '');
  const ex = exclude.map((x) => fold(x).replace(/[^a-z0-9]+/g, ' ').trim()).filter((x) => x.length >= 3);
  let best: { id: string; score: number } | undefined;
  for (const c of contacts) {
    const name = fold(c.company || '').replace(/[^a-z0-9]+/g, ' ').trim();
    let score = 0;
    const vat = (c.vatNumber || '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
    if (vat.length >= 8 && compact.includes(vat.replace(/^[a-z]{2}/, ''))) score = 3;
    else if (name.length >= 3 && !ex.includes(name) && t.includes(' ' + name + ' ')) score = 1 + Math.min(1, name.length / 20);
    if (score && (c.type === 'fournisseur' || c.type === 'soustraitant')) score += 0.5;
    if (score && (!best || score > best.score)) best = { id: c.id, score };
  }
  return best?.id;
}

export function parseSupplierQuote(rows: string[][], contacts: Contact[] = [], opts: { exclude?: string[] } = {}): ParsedQuote {
  const text = rows.map((r) => r.join(' ')).join('\n');
  const res: ParsedQuote = { lines: [] };

  // lignes : tableau avec en-tête, sinon forme des lignes
  let cols: Cols | null = null;
  let headerAt = -1;
  let firstLine = -1;
  rows.forEach((r, i) => {
    if (firstLine < 0 && res.lines.length) firstLine = i - 1;
    const cells = r.map((x) => x.trim());
    const h = headerCols(cells);
    if (h && cells.filter(Boolean).length >= 2) { cols = h; headerAt = i; return; }
    if (headerAt < 0) {
      const l = lineFromShape(cells);
      if (l) res.lines.push(l);
      return;
    }
    const filled = cells.filter(Boolean).length;
    const l = cols && cells.length > Math.max(...Object.values(cols as Cols).filter((v): v is number => v != null)) && filled >= 2 ? lineFromCols(cells, cols) : null;
    const line = l || lineFromShape(cells);
    if (line) res.lines.push(line);
  });
  // lignes à 0 € juste en dessous d'un article : texte de détail, gardé dans la désignation
  res.lines = res.lines.filter((l) => l.name.length <= 160);

  // total HT
  for (const r of rows) {
    const j = fold(r.join(' '));
    if (/(total|sous-total|totaal)/.test(j) && /(ht|htva|hors|excl|net|h\.t|subtotal|sous-total)/.test(j) && !/(ttc|tvac|incl)/.test(j)) {
      const ns = explode(r).map(parseAmount).filter((v): v is number => v != null);
      if (ns.length) res.totalHt = ns[ns.length - 1];
    }
  }

  // référence du devis
  const ref = text.match(/\b(?:devis|offre|offerte|quotation|quote|proposition|proforma|pro-forma)\s*(?:n[°o.º]*|nr\.?|num[ée]ro|#|:)\s*:?\s*([A-Z0-9][A-Z0-9\-_/.]*\d[A-Z0-9\-_/.]*)/i);
  if (ref) res.reference = ref[1].replace(/[.]$/, '');

  // période : dates des lignes qui parlent de location / livraison / retour ; sinon toutes sauf la date du devis
  const near: string[] = [];
  const other: string[] = [];
  rows.forEach((r) => {
    const j = r.join(' ');
    const ds = datesIn(j);
    if (!ds.length || NOT_PERIOD.test(j)) return;
    (PERIOD.test(j) ? near : other).push(...ds);
  });
  const pick = near.length ? near : other.length >= 2 ? other : [];
  if (pick.length) {
    const sorted = [...pick].sort();
    const first = sorted[0], last = sorted[sorted.length - 1];
    res.start = first.endsWith('T') ? first + '08:00' : first;
    res.end = last.endsWith('T') ? last + (first === last ? '23:00' : '18:00') : last;
  }

  // fournisseur
  res.supplierId = findSupplier(rows.slice(0, 40).map((r) => r.join(' ')).join('\n') + '\n' + text, contacts, opts.exclude || []);
  if (!res.supplierId) {
    const ex = (opts.exclude || []).map(fold);
    // en tête du document seulement : avant le tableau et les lignes de matériel
    const top = Math.min(8, ...[headerAt, firstLine].filter((x) => x >= 0));
    const first = rows.slice(0, top).flat().map((x) => x.trim()).find((x) => LETTERS.test(x) && x.length >= 3 && x.length <= 60 && !/devis|offre|offerte|quotation|page|date/i.test(x) && !lineFromShape([x]) && ![HEAD_QTY, HEAD_NAME, HEAD_TOTAL, HEAD_PRICE, HEAD_DAYS, HEAD_REF].some((re) => re.test(x)) && !ex.some((e) => e && fold(x).includes(e)));
    if (first) res.supplierGuess = first;
  }
  return res;
}

/** ressemblance entre deux désignations (mots en commun), de 0 à 1 */
export function nameSimilarity(a: string, b: string): number {
  const words = (s: string) => new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 2));
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  for (const w of A) if (B.has(w)) common++;
  return common / Math.min(A.size, B.size) * (2 * common / (A.size + B.size)) ** 0.5;
}

/** associe chaque ligne importée à la ligne existante la plus ressemblante (une seule fois chacune) ; -1 = nouvelle ligne */
export function matchLines(imported: { name: string }[], existing: { name: string }[], min = 0.45): number[] {
  const pairs: { i: number; j: number; s: number }[] = [];
  imported.forEach((a, i) => existing.forEach((b, j) => { const s = nameSimilarity(a.name, b.name); if (s >= min) pairs.push({ i, j, s }); }));
  pairs.sort((x, y) => y.s - x.s);
  const out = imported.map(() => -1);
  const used = new Set<number>();
  for (const p of pairs) if (out[p.i] < 0 && !used.has(p.j)) { out[p.i] = p.j; used.add(p.j); }
  return out;
}
