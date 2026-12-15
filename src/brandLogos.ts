/*
 * Logos des marques pour les étiquettes de flight case :
 * - lisibilité : un logo trop clair (ex. Shure vert fluo) est assombri en gardant sa teinte ;
 * - recherche automatique sur Wikimedia Commons (depuis l'appareil, sans serveur).
 */

/** luminance relative (WCAG) d'une couleur sRGB 0–255 */
export function luminance(r: number, g: number, b: number): number {
  const c = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}
export const contrastRatio = (l1: number, l2: number) => (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);

export function hexLum(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  return luminance((n >> 16) & 255, (n >> 8) & 255, n & 255);
}
/** contraste entre deux couleurs « #rrggbb » */
export const hexContrast = (a: string, b: string) => contrastRatio(hexLum(a), hexLum(b));
/** fond foncé : texte et logos en clair */
export const isDark = (hex: string) => hexLum(hex) < 0.18;

const toLin = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const toSrgb = (l: number) => Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));

/** luminance visée pour l'encre : contraste ≥ 4,5:1 sur papier blanc */
const TARGET = 0.17;

/**
 * Rend un logo lisible sur papier blanc : si l'encre (pixels visibles, hors fond blanc) est trop claire,
 * toute l'image est assombrie dans la même proportion (la teinte est gardée, les bords restent lisses).
 * Modifie `px` (RGBA) en place ; renvoie true si l'image a été changée.
 */
export function darkenForPaper(px: Uint8ClampedArray): boolean {
  const lums: number[] = [];
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const l = luminance(px[i], px[i + 1], px[i + 2]);
    if (l < 0.9) lums.push(l);
  }
  if (lums.length < 20) return false;
  lums.sort((a, b) => a - b);
  const med = lums[Math.floor(lums.length / 2)];
  if (contrastRatio(med, 1) >= 3) return false;
  const k = TARGET / med;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] === 0) continue;
    const l = luminance(px[i], px[i + 1], px[i + 2]);
    if (px[i + 3] >= 128 && l >= 0.9) continue; // fond blanc d'une image opaque
    px[i] = toSrgb(toLin(px[i]) * k); px[i + 1] = toSrgb(toLin(px[i + 1]) * k); px[i + 2] = toSrgb(toLin(px[i + 2]) * k);
  }
  return true;
}

/**
 * Part du bord de l'image qui est transparent ou blanc (0 à 1) :
 * 1 = logo sur fond blanc ou sans fond, 0 = logo posé sur un aplat de couleur.
 */
export function lightBorderShare(px: Uint8ClampedArray, w: number, h: number): number {
  let ok = 0, n = 0;
  const at = (x: number, y: number) => { const o = (y * w + x) * 4; n++; if (px[o + 3] < 40 || luminance(px[o], px[o + 1], px[o + 2]) > 0.85) ok++; };
  for (let x = 0; x < w; x++) { at(x, 0); at(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { at(0, y); at(w - 1, y); }
  return n ? ok / n : 1;
}

/**
 * Rend transparent le fond blanc d'un logo (seulement le blanc relié au bord : les lettres blanches
 * à l'intérieur du logo restent). Le logo s'adapte ainsi à la couleur de fond de l'étiquette.
 */
export function clearWhiteBackground(px: Uint8ClampedArray, w: number, h: number): boolean {
  if (lightBorderShare(px, w, h) < 0.9) return false;
  const white = (i: number) => px[i * 4 + 3] > 0 && luminance(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) > 0.92;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (i: number) => { if (!seen[i] && white(i)) { seen[i] = 1; stack.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  let changed = false;
  while (stack.length) {
    const i = stack.pop()!;
    px[i * 4 + 3] = 0; changed = true;
    const x = i % w, y = (i - x) / w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (y > 0) push(i - w);
    if (y < h - 1) push(i + w);
  }
  return changed;
}

/** donne une taille à un SVG qui n'a qu'une viewBox (sinon il se dessine en 0 × 0 ou 150 × 150) */
export function sizedSvg(svg: string, w = 1000): string {
  const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
  if (!vb) return svg;
  const h = Math.round(w * Number(vb[2]) / Number(vb[1]));
  return svg.replace(/<svg\b([^>]*)>/i, (_, a: string) => `<svg${a.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, '')} width="${w}" height="${h}">`);
}

/** Image (fichier, blob) → PNG réduit, rogné, assombri au besoin. */
export async function logoFromBlob(blob: Blob, max = 600): Promise<{ src: string; darkened: boolean }> {
  let b = blob;
  if (blob.type.includes('svg')) b = new Blob([sizedSvg(await blob.text())], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(b);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Image illisible')); i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth || max, img.naturalHeight || max));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round((img.naturalWidth || max) * k)); c.height = Math.max(1, Math.round((img.naturalHeight || max / 3) * k));
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    clearWhiteBackground(data.data, c.width, c.height);
    const darkened = darkenForPaper(data.data);
    // rognage des bords vides (transparents ou blancs)
    let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const o = (y * c.width + x) * 4, d = data.data;
      if (d[o + 3] > 16 && luminance(d[o], d[o + 1], d[o + 2]) < 0.95) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    ctx.putImageData(data, 0, 0);
    if (x1 < 0) return { src: c.toDataURL('image/png'), darkened };
    const p = 2, out = document.createElement('canvas');
    out.width = x1 - x0 + 1 + 2 * p; out.height = y1 - y0 + 1 + 2 * p;
    out.getContext('2d')!.drawImage(c, x0, y0, x1 - x0 + 1, y1 - y0 + 1, p, p, x1 - x0 + 1, y1 - y0 + 1);
    return { src: out.toDataURL('image/png'), darkened };
  } finally { URL.revokeObjectURL(url); }
}

/** official : logo déclaré sur Wikidata pour la marque */
export interface LogoCandidate { title: string; thumb: string; url: string; official?: boolean }

type CommonsPage = { title: string; index?: number; imageinfo?: { url: string; thumburl?: string; mime: string }[] };
const normName = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

async function getJson<T>(url: string): Promise<T> {
  let r: Response;
  try { r = await fetch(url); }
  catch { throw new Error('Pas de connexion à Wikimedia : réessaie plus tard ou importe le logo.'); }
  if (r.status === 429) throw new Error('Wikimedia limite les recherches : réessaie dans une minute.');
  if (!r.ok) throw new Error('Wikimedia indisponible (' + r.status + ')');
  return r.json() as Promise<T>;
}

const COMMONS = 'https://commons.wikimedia.org/w/api.php?';
const fmt = (mime: string) => (/svg/.test(mime) ? 0 : /jpe?g/.test(mime) ? 2 : 1);
const imgProps = { prop: 'imageinfo', iiprop: 'url|mime', iiurlwidth: '320', format: 'json', origin: '*' };

/** Logo officiel déclaré sur Wikidata (propriété P154 « logo ») des fiches qui portent ce nom. */
async function wikidataLogoFiles(b: string): Promise<string[]> {
  const W = 'https://www.wikidata.org/w/api.php?';
  const found = new Set<string>();
  for (const language of ['fr', 'en']) {
    const s = await getJson<{ search?: { id: string; label?: string; match?: { text?: string } }[] }>(W + new URLSearchParams({
      action: 'wbsearchentities', search: b, language, uselang: language, type: 'item', limit: '7', format: 'json', origin: '*',
    }));
    const ids = (s.search || []).map((x) => x.id);
    if (!ids.length) continue;
    const e = await getJson<{ entities?: Record<string, { claims?: { P154?: { mainsnak?: { datavalue?: { value?: string } } }[] } }> }>(W + new URLSearchParams({
      action: 'wbgetentities', ids: ids.join('|'), props: 'claims', format: 'json', origin: '*',
    }));
    for (const id of ids) for (const c of e.entities?.[id]?.claims?.P154 || []) {
      const v = c.mainsnak?.datavalue?.value; if (v) found.add(v);
    }
    if (found.size) break;
  }
  return [...found];
}

/**
 * Cherche des logos de la marque, dans cet ordre :
 * 1. le logo officiel indiqué sur Wikidata (le plus fiable, c'est celui des pages Wikipédia) ;
 * 2. les fichiers de Wikimedia Commons dont le NOM contient la marque (recherche dans les titres, puis dans tout le texte),
 *    ceux qui disent « logo » ou « wordmark » d'abord.
 */
export async function searchBrandLogos(brand: string, limit = 6): Promise<LogoCandidate[]> {
  const b = brand.trim();
  if (!b) return [];
  const nb = normName(b);
  // les fichiers officiels de Wikidata (une erreur ici n'empêche pas la recherche sur Commons)
  let official: string[] = [];
  try { official = await wikidataLogoFiles(b); } catch { /* on continue avec Commons */ }
  const pages: (CommonsPage & { rank: number })[] = [];
  if (official.length) {
    const d = await getJson<{ query?: { pages?: Record<string, CommonsPage> } }>(COMMONS + new URLSearchParams({
      action: 'query', titles: official.map((f) => 'File:' + f).join('|'), ...imgProps,
    }));
    for (const p of Object.values(d.query?.pages || {})) pages.push({ ...p, rank: 0 });
  }
  const words = b.replace(/["']/g, ' ').trim();
  for (const [i, q] of [`intitle:"${words}"`, `${words} logo`].entries()) {
    const d = await getJson<{ query?: { pages?: Record<string, CommonsPage> } }>(COMMONS + new URLSearchParams({
      action: 'query', generator: 'search', gsrnamespace: '6', gsrlimit: '40', gsrsearch: q, ...imgProps,
    }));
    const got = Object.values(d.query?.pages || {}).sort((x, y) => (x.index || 0) - (y.index || 0));
    for (const p of got) {
      const t = normName(p.title.replace(/^File:/, ''));
      if (!t.includes(nb)) continue;
      pages.push({ ...p, rank: (/logo|wordmark|signet|emblem/.test(t) ? 1 : 3) + i });
    }
    if (pages.filter((p) => p.rank <= 1).length >= limit) break;
  }
  const seen = new Set<string>();
  const list = pages
    .filter((p) => { const ii = p.imageinfo?.[0]; return !!ii && /svg|png|gif|webp|jpe?g/.test(ii.mime); })
    .map((p, i) => ({ p, i }))
    // logo officiel, puis « logo » dans le nom, puis le reste ; les SVG d'abord à rang égal
    // à rang égal : SVG, puis PNG/GIF/WebP, puis JPG (fond blanc enlevé à l'import)
    .sort((x, y) => x.p.rank - y.p.rank || fmt(x.p.imageinfo![0].mime) - fmt(y.p.imageinfo![0].mime) || x.i - y.i)
    .filter(({ p }) => { const u = p.imageinfo![0].url; if (seen.has(u)) return false; seen.add(u); return true; })
    .slice(0, Math.max(limit, 8))
    .map(({ p }) => ({ title: p.title.replace(/^File:/, '').replace(/\.[a-z]+$/i, ''), thumb: p.imageinfo![0].thumburl || p.imageinfo![0].url, url: p.imageinfo![0].url, official: p.rank === 0 }));
  // logos sur fond blanc ou sans fond d'abord, le logo officiel reste devant
  const scored = await Promise.all(list.map(async (c, i) => ({ c, i, light: await thumbLightBorder(c.thumb) })));
  return scored
    .sort((a, b) => Number(b.c.official) - Number(a.c.official) || Number(b.light >= 0.9) - Number(a.light >= 0.9) || a.i - b.i)
    .slice(0, limit).map((x) => x.c);
}

/** part de bord clair de la vignette (1 si elle ne peut pas être lue : on ne pénalise pas) */
async function thumbLightBorder(url: string): Promise<number> {
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const c = document.createElement('canvas');
    c.width = Math.min(160, img.naturalWidth || 160); c.height = Math.max(1, Math.round(c.width * (img.naturalHeight || 1) / (img.naturalWidth || 1)));
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return lightBorderShare(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  } catch { return 1; }
}

/** Télécharge un logo trouvé et le prépare pour l'impression. */
export async function fetchBrandLogo(c: LogoCandidate) {
  const r = await fetch(c.url);
  if (!r.ok) throw new Error('Téléchargement impossible (' + r.status + ')');
  return logoFromBlob(await r.blob());
}
