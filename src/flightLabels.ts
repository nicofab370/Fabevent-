/*
 * Étiquettes de flight case (module à part, sans lien avec les étiquettes Dymo / Brother / planches QR).
 * Mise en page « F1 » : cadre noir, logo en haut à gauche, Client/Production et Location à droite,
 * zone CONTENT (titre avec logo de la marque, quantités « 6 × », cases OUT / IN, bande des logos de marques),
 * pied de page. Impression sur papier A4 ordinaire : les étiquettes de tailles différentes sont regroupées
 * sur les pages (rotation au besoin) avec des traits de coupe aux coins.
 */
import type { Equipment, Settings } from './types';
import { hexContrast, isDark } from './brandLogos';
import { qrSvg } from './payment';

export type FcSize = '108x60' | '130x85' | '177x127' | '210x150' | '290x190';
export const FC_SIZES: { id: FcSize; w: number; h: number; label: string }[] = [
  { id: '108x60', w: 108, h: 60, label: '108 × 60 mm (petit, type Adam Hall)' },
  { id: '130x85', w: 130, h: 85, label: '130 × 85 mm' },
  { id: '177x127', w: 177, h: 127, label: '177 × 127 mm (le plus courant)' },
  { id: '210x150', w: 210, h: 150, label: '210 × 150 mm' },
  { id: '290x190', w: 290, h: 190, label: '290 × 190 mm (XL, réduite pour tenir sur A4)' },
];
export const fcDims = (s: FcSize): [number, number] => { const f = FC_SIZES.find((x) => x.id === s) || FC_SIZES[2]; return [f.w, f.h]; };

export type FcKind = 'contenu' | 'vierge' | 'standard';
export const FC_KINDS: Record<FcKind, string> = {
  contenu: 'Contenu (liste)',
  vierge: 'Vierge (à la main)',
  standard: 'Standard / générique (grand titre)',
};

export type PictoId = 'fragile' | 'haut' | 'sec' | 'empiler' | 'lourd' | 'electrique';
export const PICTOS: Record<PictoId, { label: string; svg: string }> = {
  fragile: { label: 'Fragile', svg: '<path d="M7 2h10l-1 7a4 4 0 0 1-8 0z"/><path d="M12 13v7M8 21h8"/><path d="M11.5 2.5l1.5 3-2 2.2 1.2 1.8"/>' },
  haut: { label: 'Haut', svg: '<path d="M7 19V5M4 8l3-3 3 3M17 19V5M14 8l3-3 3 3M3 22h18"/>' },
  sec: { label: 'Craint l\'humidité', svg: '<path d="M3 11a9 9 0 0 1 18 0z"/><path d="M12 11v8a2 2 0 0 1-4 0"/><path d="M6 3v1.5M12 1v1.5M18 3v1.5"/>' },
  empiler: { label: 'Ne pas empiler', svg: '<rect x="7" y="13" width="10" height="8"/><rect x="7" y="3" width="10" height="7"/><path d="M3 2l18 20M21 2L3 22"/>' },
  lourd: { label: 'Lourd', svg: '<path d="M6 9h12l2.5 12h-17z"/><path d="M9 9a3 3 0 0 1 6 0"/><path d="M9 14v4M9 16l2.5-2M9 16l2.5 2M14 14v4h2"/>' },
  electrique: { label: 'Électrique', svg: '<path d="M12 2.5L22 20.5H2z"/><path d="M13 8l-3 5h4l-3 5"/>' },
};
export const pictoSvg = (id: PictoId, color = 'currentColor') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${PICTOS[id]?.svg || ''}</svg>`;

export interface FcLine { qty: number; name: string; brand?: string }
export type FcWatermark = 'none' | 'logo' | 'marque' | 'image';

export interface FcLabel {
  id: string;
  kind: FcKind;
  size: FcSize;
  copies: number;
  /** gardée dans la file sans être imprimée */
  off?: boolean;
  /** article d'origine (flight case) : « Recharger depuis la fiche » */
  equipmentId?: string;
  title: string;
  /** marque affichée devant le titre (son logo, sinon son nom en couleur) */
  titleBrand?: string;
  client?: string;
  location?: string;
  lines: FcLine[];
  /** cases OUT / IN à cocher */
  checks: boolean;
  /** bande des logos de marques en bas : auto = seulement si plusieurs marques */
  brandRow: 'auto' | 'on' | 'off';
  /** variante de mon logo ; 'none' = pas de logo ; vide = la première */
  logoId?: string;
  watermark: FcWatermark;
  /** opacité du filigrane (0,03 – 0,4) */
  wmOpacity: number;
  pictos: PictoId[];
  /** image importée (photo, schéma…) */
  image?: string;
  color: string;
  accent: string;
  bg: string;
  /** pied de page propre à l'étiquette ; '' = aucun ; absent = celui des réglages */
  footer?: string;
  /** description sous le titre, en plus petit (ex. « PC portable, Office ») */
  subtitle?: string;
  /** QR code placé librement : position du coin haut-gauche en % du cadre, côté en mm */
  qr?: FcQr;
  /** code de l'article ou du kit d'origine (contenu du QR) */
  qrCode?: string;
  /** contenu libre du QR (étiquette sans article) : texte ou lien */
  qrText?: string;
  /** numéro de l'exemplaire (« 1 » → « #1 » après le modèle) */
  unitNo?: string;
  /** unité numérotée d'origine (son code va dans le QR) */
  unitId?: string;
}

export interface FcQr { on: boolean; x: number; y: number; size: number }

export interface FcLogo { id: string; name: string; src: string }
export interface FcSettings {
  queue?: FcLabel[];
  logos?: FcLogo[];
  /** logos des marques du contenu : clé = brandKey(marque) */
  brandLogos?: Record<string, string>;
  /** pied de page par défaut (vide = coordonnées de la société) */
  footer?: string;
  captions?: { client?: string; location?: string; content?: string };
  /** marge blanche entre le trait de coupe et le cadre (mm), 2 par défaut */
  whiteMargin?: number;
  /** logos des marques imprimés en noir (en blanc sur fond foncé) */
  monoLogos?: boolean;
  /** réglages repris par chaque nouvelle étiquette */
  defaults?: Partial<FcDefaults>;
  /** modèle propre à une taille : remplace le modèle commun pour les réglages indiqués */
  bySize?: Partial<Record<FcSize, Partial<FcStyle>>>;
}

/** réglages des nouvelles étiquettes (Modèles de documents → Étiquettes flight case) */
export type FcDefaults = Pick<FcLabel, 'size' | 'logoId' | 'color' | 'accent' | 'bg' | 'checks' | 'brandRow' | 'watermark' | 'wmOpacity' | 'footer' | 'qr'>;
/** ce qu'un modèle de taille peut changer (tout sauf la taille) */
export type FcStyle = Omit<FcDefaults, 'size'>;
export const FC_STYLE_KEYS: (keyof FcStyle)[] = ['logoId', 'color', 'accent', 'bg', 'checks', 'brandRow', 'watermark', 'wmOpacity', 'footer', 'qr'];

export const brandKey = (b?: string) => (b || '').trim().toLowerCase().replace(/\s+/g, ' ');
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const r1 = (n: number) => Math.round(n * 100) / 100;

export function newFcLabel(kind: FcKind = 'contenu', id = Math.random().toString(36).slice(2, 10)): FcLabel {
  return {
    id, kind, size: '177x127', copies: 1, title: kind === 'standard' ? 'FRAGILE' : '', lines: [], checks: true, brandRow: 'auto',
    watermark: 'none', wmOpacity: 0.1, pictos: kind === 'standard' ? ['fragile', 'haut'] : [], color: '#000000', accent: '#000000', bg: '#ffffff',
  };
}

/** réglages des nouvelles étiquettes, complétés par les valeurs d'origine ; avec une taille : son modèle par-dessus */
export function fcDefaults(f: FcSettings = {}, size?: FcSize): FcDefaults {
  const n = newFcLabel();
  const own = size ? f.bySize?.[size] : undefined;
  const d: Partial<FcDefaults> = { ...(f.defaults || {}), ...(own || {}), ...(size ? { size } : {}) };
  return {
    size: d.size || n.size, logoId: d.logoId, color: d.color || n.color, accent: d.accent || n.accent, bg: d.bg || n.bg,
    checks: d.checks ?? n.checks, brandRow: d.brandRow || n.brandRow, watermark: d.watermark && d.watermark !== 'image' ? d.watermark : 'none',
    wmOpacity: d.wmOpacity ?? n.wmOpacity, footer: d.footer, qr: d.qr && fcQrClamp(qrFor(f, d.qr, own?.qr === undefined, d.size || n.size), d.size || n.size),
  };
}

/**
 * QR du modèle commun : réglé sur la taille par défaut, il garde la même proportion
 * sur les autres tailles (un QR de 25 mm sur une 177 × 127 fait environ 12 mm sur une 108 × 60).
 */
function qrFor(f: FcSettings, q: FcQr, common: boolean, size: FcSize): FcQr {
  if (!common) return q;
  const ref = f.defaults?.size || '177x127';
  if (ref === size) return q;
  const k = Math.min(...fcDims(size)) / Math.min(...fcDims(ref));
  return { ...q, size: Math.max(10, Math.round(q.size * k)) };
}

/** la taille a-t-elle son propre modèle ? */
export const fcHasSizeTemplate = (f: FcSettings | undefined, size: FcSize) => !!f?.bySize?.[size] && Object.keys(f.bySize[size]!).length > 0;

/**
 * Changement de taille d'une étiquette : les réglages propres à l'ancienne ou à la nouvelle taille
 * sont remplacés par ceux du modèle de la nouvelle taille (le reste de l'étiquette est gardé).
 */
export function fcResize(f: FcSettings | undefined, l: FcLabel, size: FcSize): FcLabel {
  const keys = new Set<keyof FcStyle>([...Object.keys(f?.bySize?.[l.size] || {}), ...Object.keys(f?.bySize?.[size] || {})] as (keyof FcStyle)[]);
  const d = fcDefaults(f, size);
  const out: FcLabel = { ...l, size };
  for (const k of keys) {
    if (!FC_STYLE_KEYS.includes(k)) continue;
    if (d[k] === undefined) delete (out as unknown as Record<string, unknown>)[k];
    else (out as unknown as Record<string, unknown>)[k] = d[k];
  }
  // QR à la taille du modèle commun : il suit la proportion de la nouvelle taille
  if (!keys.has('qr') && l.qr && d.qr && fcDefaults(f, l.size).qr?.size === l.qr.size) out.qr = { ...l.qr, size: d.qr.size };
  if (out.qr) out.qr = fcQrClamp(out.qr, size);
  return out;
}

/** nouvelle étiquette avec les réglages par défaut */
export function newFcLabelWith(f: FcSettings | undefined, kind: FcKind, id?: string, size?: FcSize): FcLabel {
  const d = fcDefaults(f, size || f?.defaults?.size);
  const l = { ...newFcLabel(kind, id), ...d };
  if (d.footer === undefined) delete l.footer;
  if (!d.qr) delete l.qr;
  return l;
}

/** côté du QR par défaut (mm) : assez grand pour être scanné de loin, sans manger l'étiquette */
export const fcQrDefaultSize = (s: FcSize) => { const [, h] = fcDims(s); return Math.round(Math.min(32, Math.max(16, h * 0.2))); };

export type FcCorner = 'bas-droite' | 'bas-gauche' | 'haut-droite' | 'centre-droite';
/** position d'un coin (dans la zone CONTENT, au-dessus du pied de page) */
export function fcQrAt(size: FcSize, corner: FcCorner, side = fcQrDefaultSize(size)): FcQr {
  const [w, h] = fcDims(size);
  const sx = (side / w) * 100, sy = (side / h) * 100, mx = (3 / w) * 100;
  const top = 31 + (3 / h) * 100, bottom = 100 - sy - ((Math.max(4, h * 0.045) + 3) / h) * 100;
  const pos = { 'bas-droite': [100 - sx - mx, bottom], 'bas-gauche': [mx, bottom], 'haut-droite': [100 - sx - mx, top], 'centre-droite': [100 - sx - mx, (top + bottom) / 2] }[corner];
  return { on: true, x: Math.round(pos[0] * 10) / 10, y: Math.round(pos[1] * 10) / 10, size: side };
}
/** garde le QR dans le cadre */
export function fcQrClamp(q: FcQr, size: FcSize): FcQr {
  const [w, h] = fcDims(size);
  const s = Math.max(8, Math.min(q.size, Math.min(w, h) - 4));
  return { ...q, size: s, x: Math.max(0, Math.min(100 - (s / w) * 100, q.x)), y: Math.max(0, Math.min(100 - (s / h) * 100, q.y)) };
}

/** marques présentes dans le contenu (ordre d'apparition) */
export const fcBrands = (l: Pick<FcLabel, 'lines'>) => {
  const seen = new Map<string, string>();
  for (const x of l.lines) if (x.brand?.trim() && !seen.has(brandKey(x.brand))) seen.set(brandKey(x.brand), x.brand.trim());
  return [...seen.values()];
};

/**
 * Sépare « modèle (description) » ou « modèle - description » :
 * la marque et le modèle en gros, la description en plus petit.
 */
export function splitTitle(t: string): { main: string; sub: string } {
  const s = (t || '').trim();
  const par = /^(.+?)\s*[([]\s*([^()[\]]+?)\s*[)\]]\s*$/.exec(s);
  if (par) return { main: par[1].trim(), sub: par[2].trim() };
  const dash = /^(.+?)\s+[-–—]\s+(.+)$/.exec(s);
  if (dash) return { main: dash[1].trim(), sub: dash[2].trim() };
  return { main: s, sub: '' };
}

/** titre et description affichés (description vide = découpe automatique du titre) */
export const fcTitle = (l: Pick<FcLabel, 'title' | 'subtitle'>) => (l.subtitle !== undefined ? { main: l.title, sub: l.subtitle } : splitTitle(l.title));

/** retire le nom de la marque d'un titre (« Lenovo L13 » + Lenovo → « L13 ») */
export function stripBrand(title: string, brand?: string): string {
  if (!brand?.trim()) return title;
  const b = brand.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = title.replace(new RegExp(`(^|\\s)${b}(?=\\s|$)`, 'ig'), ' ').replace(/\s+/g, ' ').trim();
  return out || title;
}

/** Contenu d'un article (flight case = kit fixe : ses articles ; sinon l'article lui-même) + son contenu fourni. */
export function fcLinesFrom(e: Equipment, all: Equipment[]): FcLine[] {
  const byId = new Map(all.map((x) => [x.id, x]));
  const lines: FcLine[] = [];
  if (e.isKit && e.kitItems?.length) {
    for (const k of e.kitItems) { const it = byId.get(k.equipmentId); if (it) lines.push({ qty: k.qty || 1, name: it.name, brand: it.brand || undefined }); }
  } else lines.push({ qty: 1, name: e.name, brand: e.brand || undefined });
  for (const c of e.contents || []) lines.push({ qty: c.qty || 1, name: c.name });
  return lines;
}

/** code imprimé de l'article (même règle que labelCode dans codes.ts : code-barres, sinon code article, sinon FE-…) */
export const fcCode = (e: Pick<Equipment, 'id' | 'code' | 'barcode'>) => e.barcode || e.code?.replace(/\s+/g, '') || `FE-${e.id.slice(0, 8).toUpperCase()}`;

/** Étiquette remplie depuis une fiche article (le contenu reste modifiable ensuite). */
export function fcLabelFrom(e: Equipment, all: Equipment[], base: FcLabel = newFcLabel()): FcLabel {
  const lines = fcLinesFrom(e, all);
  const brands = fcBrands({ lines });
  const mono = brands.length === 1 ? brands[0] : undefined;
  const t = splitTitle(mono ? stripBrand(e.name, mono) : e.name);
  return { ...base, kind: 'contenu', equipmentId: e.id, qrCode: fcCode(e), lines, titleBrand: mono, title: t.main, subtitle: t.sub, location: base.location ?? e.location };
}

export interface FcCtx {
  logos: FcLogo[];
  companyLogo?: string;
  companyName: string;
  brandLogos: Record<string, string>;
  footer: string;
  captions: { client: string; location: string; content: string };
  /** marge blanche autour du cadre (mm) */
  margin?: number;
  monoLogos?: boolean;
  /** contenu du QR pour un code d'article (lien vers la fiche publique si activé, sinon le code) */
  qrPayload?: (code: string) => string;
}

export function fcCtx(s: Settings, qrPayload?: (code: string) => string): FcCtx {
  const f = s.fcLabels || {};
  const c = s.company || { name: '' };
  return {
    logos: f.logos || [], companyLogo: c.logo, companyName: c.name || '', brandLogos: f.brandLogos || {},
    footer: f.footer ?? [c.name, c.email, c.phone, c.vatNumber].filter(Boolean).join('  -  '),
    margin: f.whiteMargin ?? 2, monoLogos: !!f.monoLogos, qrPayload,
    captions: { client: f.captions?.client || 'CLIENT/PRODUCTION', location: f.captions?.location || 'LOCATION', content: f.captions?.content || 'CONTENT' },
  };
}

/** mon logo choisi pour l'étiquette */
export function fcLogoSrc(l: FcLabel, c: FcCtx): string | undefined {
  if (l.logoId === 'none') return undefined;
  return (l.logoId && c.logos.find((x) => x.id === l.logoId)?.src) || c.logos[0]?.src || c.companyLogo;
}

const brandHtml = (b: string, c: FcCtx, color: string, h = '1em', filter = '', textOnly = false) => {
  const src = textOnly ? undefined : c.brandLogos[brandKey(b)];
  return src ? `<img class="fc-bl" src="${esc(src)}" alt="${esc(b)}" style="height:${h}${filter ? `;filter:${filter}` : ''}">` : `<span class="fc-bt" style="color:${esc(color)}">${esc(b)}</span>`;
};

/**
 * Couleurs réellement imprimées, toujours lisibles : texte noir (blanc sur fond foncé) ;
 * une couleur de titre ou de cadre trop proche du fond est remplacée par la couleur du texte.
 */
export function fcColors(l: Pick<FcLabel, 'bg' | 'accent' | 'color'>, monoLogos = false) {
  const dark = isDark(l.bg);
  const ink = dark ? '#ffffff' : '#000000';
  const accentOk = hexContrast(l.accent, l.bg) >= 3;
  const frameOk = hexContrast(l.color, l.bg) >= 3;
  return {
    ink, dark, accent: accentOk ? l.accent : ink, frame: frameOk ? l.color : ink, accentOk, frameOk,
    /** sur fond foncé les logos passent en blanc ; « logos en noir » les met en noir */
    logoFilter: dark ? 'brightness(0) invert(1)' : monoLogos ? 'brightness(0)' : '',
    muted: dark ? '#cfcfcf' : '#444444',
  };
}

/**
 * Largeur estimée d'un texte en em (Arial / Calibri gras), un peu large pour ne jamais couper :
 * sert à réduire le titre et les valeurs pour qu'ils tiennent, sans mesurer dans le navigateur.
 */
export function textEm(s: string, bold = true): number {
  let w = 0;
  for (const ch of s) {
    if (ch === ' ') w += 0.3;
    else if ('iljI.,:;!|\'()[]'.includes(ch)) w += 0.32;
    else if ('ftr-/'.includes(ch)) w += 0.4;
    else if ('mwMW'.includes(ch)) w += 0.95;
    else if (ch >= 'A' && ch <= 'Z') w += 0.74;
    else if (ch >= '0' && ch <= '9') w += 0.58;
    else w += 0.6;
  }
  return w * (bold ? 1 : 0.92);
}

/**
 * Taille d'un texte pour qu'il tienne dans `widthMm` : sur une ligne si possible (jusqu'à `min` × la taille de base),
 * sinon sur `maxLines` lignes.
 */
export function fitText(text: string, baseMm: number, widthMm: number, extraEm = 0, maxLines = 2, min = 0.72): { size: number; lines: number } {
  const em = textEm(text) + extraEm;
  if (!em || widthMm <= 0) return { size: baseMm, lines: 1 };
  const one = widthMm / em;
  if (one >= baseMm * min) return { size: Math.min(baseMm, one), lines: 1 };
  // plusieurs lignes : le mot le plus long doit tenir sur une ligne
  const longest = Math.max(...text.split(/\s+/).map((w) => textEm(w)), extraEm);
  let size = Math.min(baseMm, (widthMm * maxLines * 0.9) / em, widthMm / Math.max(longest, 0.1));
  size = Math.max(size, baseMm * 0.4);
  return { size, lines: Math.min(maxLines, Math.ceil((em * size) / (widthMm * 0.9))) };
}

/** HTML d'une étiquette (dimensions en mm). */
export function fcLabelHtml(l: FcLabel, c: FcCtx): string {
  const [W, H] = fcDims(l.size);
  const m = Math.max(0, Math.min(8, c.margin ?? 0));
  const inner = fcInnerHtml(l, c, W - 2 * m, H - 2 * m);
  return m ? `<div class="fc-out" style="width:${W}mm;height:${H}mm;padding:${r1(m)}mm">${inner}</div>` : inner;
}

function fcInnerHtml(l0: FcLabel, c: FcCtx, w: number, h: number): string {
  const k = fcColors(l0, c.monoLogos);
  const l: FcLabel = { ...l0, accent: k.accent, color: k.frame };
  const lf = k.logoFilter;
  // logo de la marque : soit en filigrane, soit dans le titre, jamais les deux
  const brandAsText = l0.watermark === 'marque';
  const top = h * 0.3;
  const footText = l.footer ?? c.footer;
  const foot = footText ? Math.max(4, h * 0.045) : 0;
  const fs = Math.min(h * 0.045, 4.8);
  const small = h < 100;
  const line = `${r1(Math.max(0.25, h * 0.0028))}mm solid ${esc(l.color)}`;
  const logo = fcLogoSrc(l, c);
  const logoCell = logo
    ? `<img src="${esc(logo)}" alt="" class="fc-logo">`
    : l.logoId === 'none' ? '' : `<span class="fc-co" style="font-size:${r1(top * 0.2)}mm">${esc(c.companyName)}</span>`;
  const brands = fcBrands(l);
  const wmSrc = l.watermark === 'logo' ? logo
    : l.watermark === 'marque' ? c.brandLogos[brandKey(l.titleBrand || brands[0])]
      : l.watermark === 'image' ? l.image : undefined;
  const wm = wmSrc ? `<img class="fc-wm" src="${esc(wmSrc)}" alt="" style="opacity:${Math.min(0.4, Math.max(0.03, l.wmOpacity || 0.1))}${l.watermark === 'marque' && lf ? `;filter:${lf}` : ''}">` : '';
  const pictoSize = small ? fs * 2.4 : fs * 2.8;
  const pictos = l.pictos.length
    ? `<div class="fc-pictos" data-zone="pictos">${l.pictos.map((p) => `<span style="width:${r1(pictoSize)}mm;height:${r1(pictoSize)}mm">${pictoSvg(p, l.color)}</span>`).join('')}</div>` : '';
  const img = l.image && l.watermark !== 'image' ? `<img class="fc-img" data-zone="image" src="${esc(l.image)}" alt="">` : '';
  const side = pictos || img ? `<div class="fc-side" style="width:${r1(Math.max(pictoSize + 2, w * 0.2))}mm">${img}${pictos}</div>` : '';

  // QR : le contenu s'écarte de lui (jamais de texte caché dessous)
  const qb = fcQrBox(l, c, w, h);
  const qrSide = qb && (qb.x0 + qb.x1) / 2 > w / 2 ? 'r' : 'l';
  /** place à laisser du côté du QR, depuis le bord de l'étiquette (mm) */
  const qrRes = qb ? (qrSide === 'r' ? w - qb.x0 : qb.x1) + 1 : 0;
  const hits = (y0: number, y1: number) => !!qb && qb.y0 < y1 - 0.2 && qb.y1 > y0 + 0.2;
  const padQ = (inset: number) => `padding-${qrSide === 'r' ? 'right' : 'left'}:${r1(Math.max(0, qrRes - inset))}mm`;
  const topHit = hits(0, top);
  const footHit = foot > 0 && hits(h - foot, h);

  // Client / Location : réduits pour tenir, sur 2 lignes au besoin
  const cellW = w * 0.54 - 2.8 - 0.5 - (topHit && qrSide === 'r' ? Math.max(0, qrRes - 1.4) : 0);
  const cellValue = (v?: string) => {
    if (!v) return '<span class="fc-v"></span>';
    const f = fitText(v, fs, cellW, 0, 2, 0.75);
    return `<span class="fc-v${f.lines > 1 ? ' fc-v2' : ''}" style="font-size:${r1(f.size)}mm">${esc(v)}</span>`;
  };

  // hauteur disponible pour la liste
  const avail = h - top - foot - 1.2;
  const headH = fs * 1.35;
  const titleK = small ? 1.5 : 1.85;
  // titre : réduit pour tenir sur la largeur, sinon sur 2 lignes (plus jamais coupé)
  const sideW = side ? Math.max(pictoSize + 2, w * 0.2) + 1.5 : 0;
  const titleW0 = w - 2 * 1.4 - 1.5 - sideW - 1;
  const brandEm = l.titleBrand ? (c.brandLogos[brandKey(l.titleBrand)] && l0.watermark !== 'marque' ? 3.6 : textEm(l.titleBrand)) + 0.35 : 0;
  const tt = fcTitle(l);
  const noTxt = l.unitNo?.trim() ? `#${l.unitNo.trim().replace(/^#/, '')}` : '';
  const ctTop = top + 0.6;
  const headHit = hits(ctTop, ctTop + headH);
  const fitTitle = (tw: number) => {
    const tfit = l.kind === 'contenu' ? fitText(tt.main + (noTxt ? ' ' + noTxt : ''), fs * titleK, tw, brandEm, 2) : { size: fs * titleK, lines: 1 };
    // description : en dessous, environ moitié moins grande, jamais plus petite que la liste
    const sfit = l.kind === 'contenu' && tt.sub ? fitText(tt.sub, Math.max(fs, tfit.size * 0.55), tw, 0, 2, 0.8) : undefined;
    const titleH = l.kind === 'standard' ? 0 : tfit.size * 1.1 * tfit.lines + 2.3 + (sfit ? sfit.size * 1.15 * sfit.lines + 0.3 : 0);
    return { tfit, sfit, titleH };
  };
  // titre en pleine largeur si le QR est plus bas, sinon il se rétrécit à côté du QR
  let ft = fitTitle(titleW0);
  const titleHit = l.kind === 'contenu' && hits(ctTop + headH, ctTop + headH + ft.titleH);
  // pictos/image à droite et QR à droite : toute la colonne se décale
  const ctHit = !!side && l.kind !== 'standard' && qrSide === 'r' && hits(ctTop, h - foot);
  const qrInBody = qrRes - 1.4 - (qrSide === 'r' ? sideW : 0);
  if (titleHit && !ctHit) ft = fitTitle(titleW0 - Math.max(0, qrInBody));
  else if (ctHit) ft = fitTitle(titleW0 - Math.max(0, qrRes - 1.4));
  const { tfit, sfit, titleH } = ft;
  const showRow = l.kind === 'contenu' && (l.brandRow === 'on' || (l.brandRow === 'auto' && brands.length > 1));
  const rowBrandH = showRow ? fs * 1.3 + 2 : 0;
  const thH = l.checks ? 2.8 : 0;
  const listH = avail - headH - titleH - rowBrandH - thH - 0.5;
  const listY0 = ctTop + headH + titleH, rowY0 = h - foot - rowBrandH - 0.6;
  const listHit = !ctHit && hits(listY0, rowY0);
  const rowHit = !ctHit && showRow && hits(rowY0, h - foot);
  const bodyPad = (hit: boolean) => (hit ? ` style="${padQ(1.4 + (qrSide === 'r' ? sideW : 0))}"` : '');
  const stdHit = l.kind === 'standard' && hits(ctTop, h - foot);

  let body = '';
  if (l.kind === 'standard') {
    const stdBrandEm = l.titleBrand ? (c.brandLogos[brandKey(l.titleBrand)] && l.watermark !== 'marque' ? 3.6 : textEm(l.titleBrand)) + 0.25 : 0;
    const stdPad = stdHit ? Math.max(0, qrRes - 1.4) : 0;
    const sfit = fitText(l.title + (noTxt ? ' ' + noTxt : ''), (h - top - foot) * 0.32, Math.min(w * 0.9, w - 2 * 1.4 - 2 * stdPad), stdBrandEm, 2, 0.6);
    const bigFs = sfit.size;
    body = `<div class="fc-std" data-zone="title" style="color:${esc(l.accent)}${stdPad ? `;padding:0 ${r1(stdPad)}mm` : ''}">
      <div class="fc-stdt" style="font-size:${r1(bigFs)}mm">${l.titleBrand ? brandHtml(l.titleBrand, c, l.accent, '1em', lf, brandAsText) + ' ' : ''}<span>${esc(l.title)}${noTxt ? ` <b class="fc-no">${esc(noTxt)}</b>` : ''}</span></div>
      ${l.pictos.length ? `<div class="fc-pictos fc-stdp">${l.pictos.map((p) => `<span style="width:${r1(bigFs * 0.9)}mm;height:${r1(bigFs * 0.9)}mm">${pictoSvg(p, l.color)}</span>`).join('')}</div>` : ''}
      ${l.image ? `<img class="fc-img" src="${esc(l.image)}" alt="" style="max-height:${r1((h - top - foot) * 0.35)}mm">` : ''}
    </div>`;
  } else {
    const blank = l.kind === 'vierge';
    const rowH = (f: number) => f * 1.2 + 1.3;
    let cols = 1, f = fs, n = l.lines.length;
    // largeur de la liste (moins la colonne des pictos et la place du QR)
    const listW = w - 2 * 1.4 - 1.5 - sideW - (listHit ? Math.max(0, qrInBody) : 0) - (ctHit ? Math.max(0, qrRes - 1.4) : 0);
    /** hauteur de la liste en tenant compte des noms qui passent sur plusieurs lignes */
    /** côté des cases OUT/IN : suit la taille du texte */
    const boxMm = (size: number) => Math.max(1.8, Math.min(3.6, size * 1.15));
    /** marge haute/basse d'une ligne : se resserre quand le texte est petit */
    const padMm = (size: number) => Math.min(0.55, size * 0.22);
    const listHeight = (k: number, size: number) => {
      const per = Math.ceil(n / k);
      const colW = (listW - 6 * (k - 1)) / k - 9 - 2 - (l.checks ? 14 : 0);
      let worst = 0;
      for (let c0 = 0; c0 < k; c0++) {
        let hh = 0;
        for (const x of l.lines.slice(c0 * per, c0 * per + per)) {
          const nl = colW > 0 ? Math.max(1, Math.ceil((textEm(x.name || ' ', false) * size) / (colW * 0.92))) : 3;
          hh += Math.max(size * 1.2 * nl, l.checks ? boxMm(size) + 0.2 : 0) + 2 * padMm(size) + 0.2;
        }
        worst = Math.max(worst, hh);
      }
      return worst;
    };
    /** plus grande taille qui tient (jusqu'à 1,2 mm si vraiment nécessaire) */
    const bestSize = (k: number) => {
      let size = Math.min(fs, (listH / Math.max(1, Math.ceil(n / k)) - 1.3) / 1.2);
      while (size > 1.2 && listHeight(k, size) > listH) size -= 0.05;
      return { size: Math.max(1.2, size), fits: listHeight(k, Math.max(1.2, size)) <= listH + 0.01 };
    };
    if (blank) n = Math.max(2, Math.floor(listH / rowH(fs)));
    else {
      const one = bestSize(1);
      f = one.size;
      if (n > 1 && (n > 5 || f < fs * 0.8 || !one.fits)) {
        const two = bestSize(2);
        // 2 colonnes si c'est plus lisible, ou si une seule ne tient pas
        if ((two.fits && !one.fits) || two.size > f + 0.3 || (n > 5 && !small && two.size >= f - 0.05)) { cols = 2; f = two.size; }
      }
    }
    const total = l.lines.reduce((a, x) => a + (x.qty || 0), 0);
    const bx = r1(boxMm(f));
    const box = l.checks ? `<td class="fc-b"><i style="border-color:${esc(l.color)};width:${bx}mm;height:${bx}mm"></i></td><td class="fc-b"><i style="border-color:${esc(l.color)};width:${bx}mm;height:${bx}mm"></i></td>` : '';
    const rows = blank
      ? Array.from({ length: n }, () => `<tr><td class="fc-q fc-blank">×</td><td class="fc-n fc-blank"></td>${box}</tr>`)
      : l.lines.map((x) => `<tr><td class="fc-q">${esc(x.qty)} ×</td><td class="fc-n">${esc(x.name)}</td>${box}</tr>`);
    const per = Math.ceil(rows.length / cols);
    const th = l.checks ? `<tr><th></th><th></th><th>OUT</th><th>IN</th></tr>` : '';
    const tables = Array.from({ length: cols }, (_, i) => `<table class="fc-qt" style="font-size:${r1(f)}mm;--fc-p:${r1(padMm(f))}mm">${th}${rows.slice(i * per, i * per + per).join('')}</table>`).join('');
    const titleIn = blank
      ? `<span class="fc-blankt"></span>`
      : `${l.titleBrand ? brandHtml(l.titleBrand, c, l.accent, '1em', lf, brandAsText) : ''}<span>${esc(tt.main)}${noTxt ? ` <b class="fc-no">${esc(noTxt)}</b>` : ''}</span>`;
    body = `<div class="fc-head"${bodyPad(headHit)}><span class="fc-t">${esc(c.captions.content)}</span>${!blank && total ? `<span class="fc-tot">${total} pièce${total > 1 ? 's' : ''}</span>` : ''}</div>
      <div class="fc-main${tfit.lines > 1 ? ' fc-main2' : ''}${sfit ? ' fc-hassub' : ''}" data-zone="title" style="${titleHit && !ctHit ? padQ(1.4 + (qrSide === 'r' ? sideW : 0)) + ';' : ''}font-size:${r1(tfit.size)}mm;color:${esc(l.accent)}">${titleIn}</div>
      ${sfit ? `<div class="fc-sub${sfit.lines > 1 ? ' fc-sub2' : ''}" data-zone="title" style="${titleHit && !ctHit ? padQ(1.4 + (qrSide === 'r' ? sideW : 0)) + ';' : ''}font-size:${r1(sfit.size)}mm">${esc(tt.sub)}</div>` : ''}
      <div class="fc-tabs" data-zone="lines"${bodyPad(listHit)}>${tables}</div>
      ${showRow ? `<div class="fc-brrow" data-zone="brands" style="${rowHit ? padQ(1.4 + (qrSide === 'r' ? sideW : 0)) + ';' : ''}font-size:${r1(fs * 1.05)}mm;border-top-color:${esc(l.color)}">${brands.map((b) => brandHtml(b, c, k.muted, '1.25em', lf)).join('')}</div>` : ''}`;
  }

  return `<div class="fc" style="width:${w}mm;height:${h}mm;font-size:${r1(fs)}mm;border:${r1(Math.max(0.5, h * 0.0055))}mm solid ${esc(l.color)};background:${esc(l.bg)};color:${k.ink}">
  <div class="fc-top" style="height:${r1(top)}mm;border-bottom:${line}">
    <div class="fc-lc" data-zone="logo" style="border-right:${line}${topHit && qrSide === 'l' ? `;${padQ(0)}` : ''}">${logoCell}</div>
    <div class="fc-rc"${topHit && qrSide === 'r' ? ` style="${padQ(0)}"` : ''}>
      <div class="fc-c" data-zone="client" style="border-bottom:${line}"><span class="fc-t">${esc(c.captions.client)}</span>${cellValue(l.client)}</div>
      <div class="fc-c" data-zone="location"><span class="fc-t">${esc(c.captions.location)}</span>${cellValue(l.location)}</div>
    </div>
  </div>
  <div class="fc-ct"${ctHit ? ` style="${padQ(0)}"` : ''}>${wm}<div class="fc-body">${body}</div>${l.kind === 'standard' ? '' : side}</div>
  ${foot ? `<div class="fc-ft" data-zone="footer" style="height:${r1(foot)}mm;font-size:${r1(Math.min(foot * 0.5, 2.6))}mm;border-top:${line}${footHit ? `;${padQ(0)}` : ''}">${esc(footText)}</div>` : ''}
  ${fcQrHtml(l, c)}
</div>`;
}

/** contenu du QR : code de l'article (ou lien vers sa fiche), sinon le texte libre */
export function fcQrPayload(l: Pick<FcLabel, 'qrCode' | 'qrText'>, c: Pick<FcCtx, 'qrPayload'>): string {
  if (l.qrCode) return c.qrPayload ? c.qrPayload(l.qrCode) : l.qrCode;
  return (l.qrText || '').trim();
}

/** emplacement du QR imprimé (mm, depuis le coin haut-gauche de l'étiquette), ou rien */
export function fcQrBox(l: FcLabel, c: FcCtx, w: number, h: number) {
  if (!l.qr?.on || !fcQrPayload(l, c)) return undefined;
  const q = fcQrClamp(l.qr, l.size);
  const x0 = (q.x / 100) * w, y0 = (q.y / 100) * h;
  return { x0, y0, x1: x0 + q.size, y1: y0 + q.size };
}

function fcQrHtml(l: FcLabel, c: FcCtx): string {
  if (!l.qr?.on) return '';
  const text = fcQrPayload(l, c);
  if (!text) return '';
  const q = fcQrClamp(l.qr, l.size);
  let svg = '';
  try { svg = qrSvg(text, 100, 0); } catch { return ''; }
  // sur fond clair : sans fond (le filigrane reste visible, la marge autour reste vide) ;
  // sur fond foncé ou coloré : fond blanc, sinon illisible au scanner
  const light = !l.bg || hexContrast(l.bg, '#000000') >= 12;
  return `<div class="fc-qr" data-zone="qr" style="background:${light ? 'transparent' : '#fff'};left:${q.x}%;top:${q.y}%;width:${q.size}mm;height:${q.size}mm;padding:${r1(q.size * 0.06)}mm">${svg.replace(/width="100" height="100"/, 'width="100%" height="100%"')}</div>`;
}

export const FC_CSS = `.fc{position:relative;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;color:#000;font-family:Calibri,Carlito,Arial,Helvetica,sans-serif;line-height:1.15;text-align:left}
.fc *{box-sizing:border-box}
.fc-out{box-sizing:border-box;background:#fff}
.fc-top{display:flex;flex:none}.fc-lc{width:46%;display:flex;align-items:center;justify-content:center;padding:1.5mm 2mm;overflow:hidden}
.fc-logo{max-width:100%;max-height:100%;object-fit:contain}.fc-co{font-weight:900;font-family:Arial,sans-serif;text-align:center}
.fc-rc{flex:1;display:flex;flex-direction:column;min-width:0}.fc-c{flex:1;padding:.6mm 1.4mm;overflow:hidden;min-height:0}
.fc-t{display:block;line-height:1.1}.fc-v{display:block;font-weight:700;margin-top:.4mm;overflow:hidden;white-space:nowrap;line-height:1.1}
.fc-v2{white-space:normal;overflow-wrap:anywhere}
.fc-ct{position:relative;flex:1;min-height:0;display:flex;padding:.6mm 1.4mm}
.fc-body{position:relative;z-index:1;flex:1;min-width:0;display:flex;flex-direction:column}
.fc-wm{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);max-width:75%;max-height:80%;object-fit:contain;z-index:0;pointer-events:none}
.fc-head{flex:none;display:flex;justify-content:space-between;align-items:baseline}.fc-tot{font-weight:700;opacity:.75;font-size:.9em}
.fc-main{flex:none;display:flex;align-items:baseline;gap:.35em;font-weight:900;font-family:Arial,Helvetica,sans-serif;letter-spacing:-.01em;margin:1.2mm 0 1mm 1.5mm;line-height:1.05;white-space:nowrap;overflow:hidden}
.fc-main span{overflow:hidden}.fc-main img.fc-bl{align-self:center;flex:none}
.fc-no{white-space:nowrap}.fc-main.fc-hassub{margin-bottom:.2mm}.fc-sub{flex:none;margin:0 0 1mm 1.5mm;font-weight:400;line-height:1.15;white-space:nowrap;overflow:hidden;opacity:.85}.fc-sub2{white-space:normal;overflow-wrap:anywhere}
.fc-main2{white-space:normal;align-items:center;line-height:1.08}.fc-main2 span{overflow-wrap:anywhere}
.fc-blankt{flex:1;border-bottom:.25mm dotted rgba(128,128,128,.9);height:1em}
.fc-tabs{display:flex;gap:6mm;margin-left:1.5mm;min-height:0;overflow:hidden}
.fc-qt{border-collapse:collapse;flex:1;align-self:flex-start}
.fc-qt th{font:700 2.1mm Arial,sans-serif;letter-spacing:.06em;opacity:.75;width:7mm;padding:0 0 .4mm}.fc-qt th:first-child,.fc-qt th:nth-child(2){width:auto}
.fc-qt td{padding:var(--fc-p,.55mm) 0;border-bottom:.2mm solid rgba(128,128,128,.4);line-height:1.2}
.fc-q{font-weight:700;text-align:right;padding-right:2mm!important;width:9mm;white-space:nowrap}.fc-n{padding-right:2mm!important;overflow-wrap:anywhere}
.fc-blank{border-bottom:.2mm dotted rgba(128,128,128,.9)!important;color:rgba(128,128,128,.9);height:1.2em}
.fc-b{width:7mm}.fc-b i{display:block;width:3.6mm;height:3.6mm;border:.3mm solid #000;border-radius:.5mm;margin:auto}
.fc-brrow{margin-top:auto;border-top:.25mm solid #ccc;padding:1mm 0 .3mm;display:flex;justify-content:space-around;align-items:center;gap:2mm;overflow:hidden}
.fc-bl{height:1em;max-width:30mm;object-fit:contain;vertical-align:middle}.fc-bt{font-family:Arial,sans-serif;font-weight:900;letter-spacing:-.02em;white-space:nowrap}
.fc-side{position:relative;z-index:1;flex:none;display:flex;flex-direction:column;align-items:flex-end;justify-content:flex-end;gap:1.5mm;padding-left:1.5mm}
.fc-img{max-width:100%;max-height:60%;object-fit:contain}
.fc-pictos{display:flex;flex-wrap:wrap;gap:1mm;justify-content:flex-end}.fc-pictos span{display:inline-block}.fc-pictos svg{width:100%;height:100%;display:block}
.fc-std{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2mm;text-align:center}
.fc-stdt{font-family:Arial,Helvetica,sans-serif;font-weight:900;letter-spacing:-.01em;line-height:1;display:flex;align-items:center;gap:.25em;max-width:100%;overflow:hidden}
.fc-stdp{justify-content:center;gap:3mm}
.fc-qr{position:absolute;z-index:3;background:#fff;box-sizing:border-box;line-height:0}.fc-qr svg{display:block;width:100%;height:100%}
.fc-ft{display:flex;align-items:center;justify-content:center;white-space:nowrap;overflow:hidden;flex:none}`;

// ——— Regroupement sur A4 ———

export const A4 = { w: 210, h: 297 };
export const FC_MARGIN = 6;
export const FC_GAP = 4;

export interface FcPlaced { label: FcLabel; x: number; y: number; w: number; h: number; rot: boolean; scale: number }
interface Rect { x: number; y: number; w: number; h: number }

/** Taille à l'impression : réduite si elle ne tient pas sur la page (290 × 190). */
export function fcPrintSize(l: FcLabel, W = A4.w - 2 * FC_MARGIN, H = A4.h - 2 * FC_MARGIN) {
  const [w, h] = fcDims(l.size);
  const scale = Math.min(1, Math.max(Math.min(W / w, H / h), Math.min(W / h, H / w)));
  return { w: w * scale, h: h * scale, scale };
}

/**
 * Range les étiquettes (avec leurs exemplaires) sur des pages A4, rotation de 90° permise
 * (« MaxRects », meilleur côté court). Renvoie les pages et la position de chaque étiquette en mm (dans la marge).
 */
export function packFc(labels: FcLabel[], page = A4, margin = FC_MARGIN, gap = FC_GAP): FcPlaced[][] {
  const W = page.w - 2 * margin, H = page.h - 2 * margin;
  const items: { label: FcLabel; w: number; h: number; scale: number; i: number }[] = [];
  for (const l of labels) {
    if (l.off) continue;
    const s = fcPrintSize(l, W, H);
    for (let k = 0; k < Math.max(1, Math.round(l.copies || 1)); k++) items.push({ label: l, ...s, i: items.length });
  }
  items.sort((a, b) => b.w * b.h - a.w * a.h || Math.max(b.w, b.h) - Math.max(a.w, a.h) || a.i - b.i);
  const pages: { free: Rect[]; placed: FcPlaced[] }[] = [];
  const eps = 1e-6;
  const fits = (r: Rect, w: number, h: number) => w <= r.w + eps && h <= r.h + eps;
  for (const it of items) {
    const pw = it.w + gap, ph = it.h + gap;
    let best: { p: number; r: Rect; rot: boolean; score: number } | undefined;
    for (let p = 0; p < pages.length && !best; p++) {
      for (const r of pages[p].free) {
        for (const rot of [false, true]) {
          const w = rot ? ph : pw, h = rot ? pw : ph;
          if (!fits(r, w, h)) continue;
          const score = Math.min(r.w - w, r.h - h) + (r.y * 1000 + r.x) * 1e-3;
          if (!best || score < best.score) best = { p, r, rot, score };
        }
      }
    }
    if (!best) {
      pages.push({ free: [{ x: 0, y: 0, w: W + gap, h: H + gap }], placed: [] });
      const p = pages.length - 1, r = pages[p].free[0];
      best = { p, r, rot: !fits(r, pw, ph), score: 0 };
    }
    const pg = pages[best.p];
    const used: Rect = { x: best.r.x, y: best.r.y, w: best.rot ? ph : pw, h: best.rot ? pw : ph };
    pg.placed.push({ label: it.label, x: used.x, y: used.y, w: best.rot ? it.h : it.w, h: best.rot ? it.w : it.h, rot: best.rot, scale: it.scale });
    // découpe des rectangles libres (MaxRects)
    const next: Rect[] = [];
    for (const r of pg.free) {
      if (used.x >= r.x + r.w - eps || used.x + used.w <= r.x + eps || used.y >= r.y + r.h - eps || used.y + used.h <= r.y + eps) { next.push(r); continue; }
      if (used.x > r.x + eps) next.push({ x: r.x, y: r.y, w: used.x - r.x, h: r.h });
      if (used.x + used.w < r.x + r.w - eps) next.push({ x: used.x + used.w, y: r.y, w: r.x + r.w - used.x - used.w, h: r.h });
      if (used.y > r.y + eps) next.push({ x: r.x, y: r.y, w: r.w, h: used.y - r.y });
      if (used.y + used.h < r.y + r.h - eps) next.push({ x: r.x, y: used.y + used.h, w: r.w, h: r.y + r.h - used.y - used.h });
    }
    const inside = (a: Rect, b: Rect) => a.x >= b.x - eps && a.y >= b.y - eps && a.x + a.w <= b.x + b.w + eps && a.y + a.h <= b.y + b.h + eps;
    pg.free = next.filter((a, i) => !next.some((b, j) => j !== i && inside(a, b) && (!inside(b, a) || j < i)));
  }
  return pages.map((p) => p.placed.sort((a, b) => a.y - b.y || a.x - b.x));
}

/** HTML d'une page A4 : étiquettes placées + traits de coupe aux coins. */
export function fcPageHtml(placed: FcPlaced[], c: FcCtx, margin = FC_MARGIN): string {
  const marks: string[] = [];
  const L = 3, o = 0.6;
  for (const p of placed) {
    const x0 = margin + p.x, y0 = margin + p.y, x1 = x0 + p.w, y1 = y0 + p.h;
    for (const [x, y, dx, dy] of [[x0, y0, -1, -1], [x1, y0, 1, -1], [x0, y1, -1, 1], [x1, y1, 1, 1]] as const) {
      marks.push(`<line x1="${r1(x + dx * o)}" y1="${y}" x2="${r1(x + dx * (o + L))}" y2="${y}"/><line x1="${x}" y1="${r1(y + dy * o)}" x2="${x}" y2="${r1(y + dy * (o + L))}"/>`);
    }
  }
  const labels = placed.map((p) => {
    const tf = p.rot ? `translateX(${r1(p.w)}mm) rotate(90deg) scale(${p.scale})` : `scale(${p.scale})`;
    return `<div class="fc-slot" style="left:${r1(margin + p.x)}mm;top:${r1(margin + p.y)}mm;width:${r1(p.w)}mm;height:${r1(p.h)}mm"><div style="transform-origin:0 0;transform:${tf}">${fcLabelHtml(p.label, c)}</div></div>`;
  }).join('');
  return `<div class="fc-page">${labels}<svg class="fc-marks" viewBox="0 0 ${A4.w} ${A4.h}" width="${A4.w}mm" height="${A4.h}mm" stroke="#000" stroke-width="0.15">${marks.join('')}</svg></div>`;
}

export const FC_PAGE_CSS = `.fc-page{position:relative;width:${A4.w}mm;height:${A4.h}mm;overflow:hidden;background:#fff}
.fc-slot{position:absolute}.fc-marks{position:absolute;left:0;top:0;pointer-events:none}`;

/** Document à imprimer (toutes les pages). */
export function fcPrintHtml(pages: FcPlaced[][], c: FcCtx): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Étiquettes flight case</title><style>
@page{size:A4 portrait;margin:0}html,body{margin:0;padding:0}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
${FC_CSS}
${FC_PAGE_CSS}
.fc-page{page-break-after:always;break-after:page}.fc-page:last-child{page-break-after:auto;break-after:auto}
@media screen{body{background:#888}.fc-page{margin:5mm auto;box-shadow:0 1mm 4mm rgba(0,0,0,.3)}}
</style></head><body>${pages.map((p) => fcPageHtml(p, c)).join('')}</body></html>`;
}
