/**
 * Vrai PDF vectoriel (texte sélectionnable, net à tout zoom) d'un document HTML.
 *
 * Le navigateur met le document en page lui-même (comme l'aperçu), avec une police intégrée au PDF
 * (Liberation Sans, métriques identiques à Arial) ; puis chaque élément est redessiné dans le PDF à sa
 * position exacte : fonds, bordures (coins arrondis), textes (mot par mot), images et codes (QR).
 * Les pages sont coupées entre deux lignes de tableau, titres ou paragraphes, jamais au milieu d'une ligne.
 */
import regularUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf?url';
import boldUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf?url';
import italicUrl from 'pdfjs-dist/standard_fonts/LiberationSans-Italic.ttf?url';
import boldItalicUrl from 'pdfjs-dist/standard_fonts/LiberationSans-BoldItalic.ttf?url';
import type { jsPDF as JsPDF } from 'jspdf';

const WIDTH_PX = 794; // largeur de mise en page (comme l'aperçu à l'écran)
const MARGIN_MM = 10;
const FAMILY = 'FabPdfSans';
const STYLES = [
  ['normal', regularUrl, 'normal', 'normal'],
  ['bold', boldUrl, 'bold', 'normal'],
  ['italic', italicUrl, 'normal', 'italic'],
  ['bolditalic', boldItalicUrl, 'bold', 'italic'],
] as const;
/** métriques de Liberation Sans (en em) : sommet de la ligne → ligne de base */
const ASCENT = 0.905;

let fontCache: Promise<{ b64: string[]; urls: string[] }> | null = null;
function loadFonts() {
  fontCache ??= Promise.all(STYLES.map(async ([, url]) => {
    const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { b64: btoa(bin), url: URL.createObjectURL(new Blob([buf], { type: 'font/ttf' })) };
  })).then((l) => ({ b64: l.map((x) => x.b64), urls: l.map((x) => x.url) }));
  fontCache.catch(() => { fontCache = null; });
  return fontCache;
}

type RGBA = [number, number, number, number];
function color(c: string): RGBA | null {
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  const a = p.length > 3 ? p[3] : 1;
  return a < 0.02 ? null : [p[0], p[1], p[2], a];
}
/** couleur posée sur fond blanc (le PDF n'a pas besoin de transparence pour des aplats) */
const onWhite = (c: RGBA): [number, number, number] => [0, 1, 2].map((i) => Math.round(c[i] * c[3] + 255 * (1 - c[3]))) as [number, number, number];

/** image (img, svg) → PNG pour le PDF, à 3 × la taille affichée */
async function rasterize(el: Element, w: number, h: number): Promise<string | null> {
  let src: string;
  if (el instanceof HTMLImageElement) src = el.currentSrc || el.src;
  else {
    const svg = el.cloneNode(true) as SVGSVGElement;
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  }
  if (!src) return null;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  const ok = await new Promise<boolean>((r) => { img.onload = () => r(true); img.onerror = () => r(false); img.src = src; });
  if (!ok) return null;
  const k = 3, c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const ctx = c.getContext('2d')!;
  // QR et codes : pixels nets
  ctx.imageSmoothingEnabled = !(el instanceof SVGSVGElement);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  try { return c.toDataURL('image/png'); } catch { return null; }
}

interface Word { x: number; y: number; h: number; text: string; size: number; style: string; color: [number, number, number]; spacing: number }

/** mots d'un nœud texte, avec leur position réelle (un mot coupé en fin de ligne donne deux morceaux) */
function wordsOf(node: Text, st: CSSStyleDeclaration, ox: number, oy: number): Word[] {
  const s = node.data;
  if (!s.trim()) return [];
  const range = document.createRange();
  const size = parseFloat(st.fontSize);
  const bold = (parseInt(st.fontWeight) || 400) >= 600;
  const italic = st.fontStyle === 'italic' || st.fontStyle === 'oblique';
  const style = bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal';
  const col = onWhite(color(st.color) || [0, 0, 0, 1]);
  const spacing = parseFloat(st.letterSpacing) || 0;
  const tt = st.textTransform;
  const out: Word[] = [];
  let cur: { text: string; x: number; top: number; h: number; right: number } | null = null;
  const flush = () => { if (cur && cur.text.trim()) out.push({ x: cur.x - ox, y: cur.top - oy, h: cur.h, text: cur.text, size, style, color: col, spacing }); cur = null; };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (/\s/.test(ch)) { flush(); continue; }
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const r = range.getClientRects()[0];
    if (!r || (!r.width && !r.height)) continue;
    // nouvelle ligne (ou trou dans le mot) : nouveau morceau
    if (cur && (Math.abs(r.top - cur.top) > 1 || r.left < cur.right - 1 || r.left > cur.right + size * 0.6)) flush();
    if (!cur) cur = { text: '', x: r.left, top: r.top, h: r.height, right: r.left };
    cur.text += ch;
    cur.right = r.right;
  }
  flush();
  if (tt === 'uppercase') out.forEach((w) => { w.text = w.text.toLocaleUpperCase('fr'); });
  else if (tt === 'lowercase') out.forEach((w) => { w.text = w.text.toLocaleLowerCase('fr'); });
  return out;
}

/** endroits où une page peut se terminer (bas de ligne de tableau, de titre, de paragraphe…) */
function pageBreaks(root: HTMLElement, pagePx: number): [number, number][] {
  const top = root.getBoundingClientRect().top;
  const total = root.scrollHeight;
  const cuts = [...root.querySelectorAll('tr, h1, h2, h3, p, section, .sign, .totals, .text, .foot, li, .grp')]
    .map((el) => el.getBoundingClientRect().bottom - top)
    .filter((y) => y > 0)
    .sort((a, b) => a - b);
  // une ligne de tableau ne doit pas commencer juste avant la coupe (« orpheline ») : on garde la coupe telle quelle
  const pages: [number, number][] = [];
  let y = 0;
  while (y < total - 1) {
    let end = Math.min(total, y + pagePx);
    if (end < total) {
      const best = cuts.filter((c) => c > y + pagePx * 0.5 && c <= end).pop();
      if (best) end = best;
    }
    pages.push([y, end]);
    y = end;
  }
  return pages.length ? pages : [[0, total]];
}

/** Rend `html` (avec sa feuille de style) en PDF vectoriel A4. */
export async function htmlToVectorPdf(html: string, css: string): Promise<Blob> {
  const [{ jsPDF }, fonts] = await Promise.all([import('jspdf'), loadFonts()]);
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${WIDTH_PX}px;background:#fff;color:#111;z-index:-1`;
  const faces = STYLES.map(([, , w, s], i) => `@font-face{font-family:${FAMILY};src:url(${fonts.urls[i]}) format("truetype");font-weight:${w === 'bold' ? 700 : 400};font-style:${s}}`).join('');
  host.innerHTML = `<style>${faces}${css}</style><style>.pdf-root .doc{width:${WIDTH_PX}px;max-width:none}.pdf-root,.pdf-root *{font-family:${FAMILY}!important;-webkit-font-smoothing:auto}</style><div class="pdf-root">${html}</div>`;
  document.body.appendChild(host);
  try {
    await Promise.all(STYLES.map(([, , w, s]) => document.fonts.load(`${s} ${w === 'bold' ? 700 : 400} 12px ${FAMILY}`)));
    const root = host.querySelector('.pdf-root') as HTMLElement;
    await Promise.all([...root.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
    const rootBox = root.getBoundingClientRect();
    const ox = rootBox.left, oy = rootBox.top;

    const pdf: JsPDF = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    STYLES.forEach(([name], i) => { pdf.addFileToVFS(`${FAMILY}-${name}.ttf`, fonts.b64[i]); pdf.addFont(`${FAMILY}-${name}.ttf`, FAMILY, name); });
    const contentW = 210 - 2 * MARGIN_MM;
    const k = contentW / WIDTH_PX; // mm par px
    const pagePx = (297 - 2 * MARGIN_MM) / k;
    const pages = pageBreaks(root, pagePx);

    // tout ce qu'il faut dessiner, en coordonnées du document (px)
    type Box = { x: number; y: number; w: number; h: number };
    const fills: (Box & { c: [number, number, number]; r: number; stroke?: number; corners?: boolean[] })[] = [];
    const lines: { x1: number; y1: number; x2: number; y2: number; w: number; c: [number, number, number]; dash: boolean }[] = [];
    const images: (Box & { data: string })[] = [];
    const words: Word[] = [];
    const walk = async (el: Element) => {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') return;
      const b = el.getBoundingClientRect();
      const box = { x: b.left - ox, y: b.top - oy, w: b.width, h: b.height };
      if (el instanceof SVGSVGElement || el instanceof HTMLImageElement) {
        if (box.w > 0 && box.h > 0) { const data = await rasterize(el, box.w, box.h); if (data) images.push({ ...box, data }); }
        return;
      }
      if (box.w > 0 && box.h > 0) {
        const bg = color(st.backgroundColor);
        // coins arrondis : un seul rayon, et les coins non arrondis (cellule d'angle d'un en-tête…)
        const radii = [st.borderTopLeftRadius, st.borderTopRightRadius, st.borderBottomRightRadius, st.borderBottomLeftRadius].map((x) => parseFloat(x) || 0);
        const r = Math.max(...radii);
        const corners = radii.map((x) => x > 0);
        if (bg) fills.push({ ...box, c: onWhite(bg), r, corners });
        // barre intérieure (box-shadow: inset Npx 0 0 couleur) : contenu de kit…
        for (const m of st.boxShadow.matchAll(/(rgba?\([^)]*\))\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+0px(?:\s+0px)?\s+inset/g)) {
          const c = color(m[1]), dx = parseFloat(m[2]), dy = parseFloat(m[3]);
          if (!c) continue;
          if (dx) fills.push({ x: dx > 0 ? box.x : box.x + box.w + dx, y: box.y, w: Math.abs(dx), h: box.h, c: onWhite(c), r: 0 });
          if (dy) fills.push({ x: box.x, y: dy > 0 ? box.y : box.y + box.h + dy, w: box.w, h: Math.abs(dy), c: onWhite(c), r: 0 });
        }
        const side = (s: 'Top' | 'Right' | 'Bottom' | 'Left') => {
          const w = parseFloat(st.getPropertyValue(`border-${s.toLowerCase()}-width`)) || 0;
          const style = st.getPropertyValue(`border-${s.toLowerCase()}-style`);
          const c = color(st.getPropertyValue(`border-${s.toLowerCase()}-color`));
          return w > 0 && c && style !== 'none' && style !== 'hidden' ? { w, c: onWhite(c), dash: style === 'dashed' || style === 'dotted' } : null;
        };
        const T = side('Top'), R = side('Right'), B = side('Bottom'), L = side('Left');
        // cadre arrondi complet : un seul tracé
        if (r > 0 && T && R && B && L && T.w === B.w) fills.push({ ...box, c: T.c, r, stroke: T.w });
        else {
          if (T) lines.push({ x1: box.x, y1: box.y + T.w / 2, x2: box.x + box.w, y2: box.y + T.w / 2, w: T.w, c: T.c, dash: T.dash });
          if (B) lines.push({ x1: box.x, y1: box.y + box.h - B.w / 2, x2: box.x + box.w, y2: box.y + box.h - B.w / 2, w: B.w, c: B.c, dash: B.dash });
          if (L) lines.push({ x1: box.x + L.w / 2, y1: box.y, x2: box.x + L.w / 2, y2: box.y + box.h, w: L.w, c: L.c, dash: L.dash });
          if (R) lines.push({ x1: box.x + box.w - R.w / 2, y1: box.y, x2: box.x + box.w - R.w / 2, y2: box.y + box.h, w: R.w, c: R.c, dash: R.dash });
        }
      }
      for (const n of Array.from(el.childNodes)) {
        if (n.nodeType === Node.TEXT_NODE) words.push(...wordsOf(n as Text, st, ox, oy));
        else if (n.nodeType === Node.ELEMENT_NODE && !(n instanceof HTMLStyleElement) && !(n instanceof HTMLScriptElement)) await walk(n as Element);
      }
    };
    await walk(root);

    pages.forEach(([y0, y1], pi) => {
      if (pi) pdf.addPage();
      const X = (x: number) => MARGIN_MM + x * k, Y = (y: number) => MARGIN_MM + (y - y0) * k;
      const inPage = (top: number, h: number) => top + h > y0 + 0.5 && top < y1 - 0.5;
      // fonds et cadres (coupés à la page)
      for (const f of fills) {
        if (!inPage(f.y, f.h)) continue;
        const top = Math.max(f.y, y0), bot = Math.min(f.y + f.h, y1);
        const whole = top === f.y && bot === f.y + f.h;
        if (f.stroke) {
          pdf.setDrawColor(...f.c); pdf.setLineWidth(f.stroke * k);
          const s = f.stroke / 2;
          if (whole) pdf.roundedRect(X(f.x + s), Y(f.y + s), (f.w - 2 * s) * k, (f.h - 2 * s) * k, f.r * k, f.r * k, 'S');
          else pdf.rect(X(f.x + s), Y(top), (f.w - 2 * s) * k, (bot - top) * k, 'S');
          continue;
        }
        pdf.setFillColor(...f.c);
        if (whole && f.r > 0) {
          const r = Math.min(f.r, f.w / 2, f.h / 2);
          pdf.roundedRect(X(f.x), Y(f.y), f.w * k, f.h * k, r * k, r * k, 'F');
          // coins qui restent carrés
          const sq: [number, number][] = [[f.x, f.y], [f.x + f.w - r, f.y], [f.x + f.w - r, f.y + f.h - r], [f.x, f.y + f.h - r]];
          (f.corners || []).forEach((on, i) => { if (!on) pdf.rect(X(sq[i][0]), Y(sq[i][1]), r * k, r * k, 'F'); });
        } else pdf.rect(X(f.x), Y(top), f.w * k, (bot - top) * k, 'F');
      }
      for (const l of lines) {
        const top = Math.min(l.y1, l.y2), h = Math.abs(l.y2 - l.y1);
        if (!inPage(top - l.w, h + 2 * l.w)) continue;
        pdf.setDrawColor(...l.c); pdf.setLineWidth(l.w * k);
        pdf.setLineDashPattern(l.dash ? [1.2, 0.8] : [], 0);
        pdf.line(X(l.x1), Y(Math.max(y0, Math.min(y1, l.y1))), X(l.x2), Y(Math.max(y0, Math.min(y1, l.y2))));
      }
      pdf.setLineDashPattern([], 0);
      for (const im of images) if (im.y + im.h / 2 >= y0 && im.y + im.h / 2 < y1) pdf.addImage(im.data, 'PNG', X(im.x), Y(im.y), im.w * k, im.h * k, undefined, 'FAST');
      // texte : chaque mot à sa place, sur la page où se trouve le milieu de sa ligne
      for (const w of words) {
        const mid = w.y + w.h / 2;
        if (mid < y0 || mid >= y1) continue;
        pdf.setFont(FAMILY, w.style);
        pdf.setFontSize(w.size * k / 0.3528);
        pdf.setTextColor(...w.color);
        // ligne de base : haut de la boîte du caractère + montant de la police (la boîte fait ascent + descent)
        const base = w.y + (w.h - w.size * 1.117) / 2 + w.size * ASCENT;
        pdf.text(w.text, X(w.x), Y(base), w.spacing ? { charSpace: w.spacing * k } : undefined);
      }
    });
    return pdf.output('blob');
  } finally {
    host.remove();
  }
}
