/**
 * PDF généré dans le navigateur (hors ligne compris) à partir du HTML d'un document :
 * vectoriel (voir pdfVector.ts), ou image en secours.
 * Les bibliothèques ne sont chargées qu'au premier PDF, pour garder l'application légère.
 *
 * Secours (PDF image) : le rendu visuel passe par html2canvas (une image par page A4), mais chaque mot du HTML
 * est en plus écrit en texte réel invisible (rendering mode 3) par-dessus l'image :
 * le texte des PDF produits est donc sélectionnable, copiable et recherchable.
 */

const A4_WIDTH_PX = 794; // 210 mm à 96 ppp
const MARGIN_MM = 10;

type PdfWord = { x: number; y: number; h: number; text: string; family: string; style: string; size: number };
// x, y, h en px canvas (échelle html2canvas), origine = coin haut-gauche de la racine rendue

/** Police standard jsPDF (helvetica / times / courier) la plus proche de la police calculée du DOM. */
const pdfFontOf = (cs: CSSStyleDeclaration) => {
  const fam = cs.fontFamily.toLowerCase();
  const family = fam.includes('courier') || fam.includes('mono') ? 'courier' : fam.includes('times') || fam.includes('serif') ? 'times' : 'helvetica';
  const bold = cs.fontWeight === 'bold' || parseInt(cs.fontWeight, 10) >= 600;
  const italic = cs.fontStyle === 'italic' || cs.fontStyle === 'oblique';
  return { family, style: bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal', size: parseFloat(cs.fontSize) || 16 };
};

/** Découpe le DOM rendu en mots, avec leur position, pour la couche de texte invisible du PDF. */
const collectWords = (root: HTMLElement, scale: number): PdfWord[] => {
  const rootRect = root.getBoundingClientRect();
  const words: PdfWord[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const p = node.parentElement;
      if (!p || p.closest('script, style, noscript, textarea')) return NodeFilter.FILTER_REJECT;
      const cs = getComputedStyle(p);
      if (cs.display === 'none' || cs.visibility === 'hidden') return NodeFilter.FILTER_REJECT;
      return node.nodeValue && /\S/.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const range = document.createRange();
  let node: Text | null;
  while ((node = walker.nextNode() as Text | null)) {
    const font = pdfFontOf(getComputedStyle(node.parentElement as HTMLElement));
    const text = node.nodeValue || '';
    const parts = text.split(/(\s+)/);
    let offset = 0;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part && !/^\s+$/.test(part)) {
        range.setStart(node, offset);
        range.setEnd(node, offset + part.length);
        const rect = range.getClientRects()[0] || range.getBoundingClientRect();
        if (rect && rect.width > 0) {
          const sep = parts[i + 1];
          words.push({
            x: (rect.left - rootRect.left) * scale,
            y: (rect.top - rootRect.top) * scale,
            h: rect.height * scale,
            text: sep && /^\s+$/.test(sep) ? part + ' ' : part,
            family: font.family, style: font.style, size: font.size,
          });
        }
      }
      offset += part.length;
    }
  }
  return words;
};

/**
 * Rend `html` (avec sa feuille de style) hors écran, puis le découpe en pages A4
 * sans couper une ligne de tableau ni un paragraphe en deux.
 */
export async function htmlToPdf(html: string, css: string): Promise<Blob> {
  // PDF vectoriel (texte sélectionnable, identique à l'aperçu) ; en cas d'échec, PDF image comme avant
  try {
    const { htmlToVectorPdf } = await import('./pdfVector');
    return await htmlToVectorPdf(html, css);
  } catch (e) {
    console.warn('PDF vectoriel impossible, PDF image à la place', e);
    return htmlToPdfImage(html, css);
  }
}

/** PDF « image » (capture de la page découpée en A4) : solution de secours */
export async function htmlToPdfImage(html: string, css: string): Promise<Blob> {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas-pro')]);
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${A4_WIDTH_PX}px;background:#fff;color:#111;z-index:-1`;
  host.innerHTML = `<style>${css}</style><style>.pdf-root .doc{width:${A4_WIDTH_PX}px;max-width:none}</style><div class="pdf-root">${html}</div>`;
  document.body.appendChild(host);
  try {
    const root = host.querySelector('.pdf-root') as HTMLElement;
    // images (logo, QR) : on attend qu'elles soient chargées
    await Promise.all([...root.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
    const scale = 2;
    const canvas = await html2canvas(root, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: A4_WIDTH_PX });

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    const pageW = 210 - 2 * MARGIN_MM;
    const pageH = 297 - 2 * MARGIN_MM;
    const pxPerMm = canvas.width / pageW;
    const pagePx = Math.floor(pageH * pxPerMm);
    // taille de police (pt) d'un px CSS une fois l'image ramenée à pageW mm de large
    const ptPerPx = (72 / 96) * (pageW / 210);

    // endroits où l'on peut couper : bas des lignes, titres, paragraphes
    const top = root.getBoundingClientRect().top;
    const cuts = [...root.querySelectorAll('tr, h1, h2, h3, p, section, .sign, .totals, .text, .foot')]
      .map((el) => Math.round((el.getBoundingClientRect().bottom - top) * scale))
      .filter((y) => y > 0)
      .sort((a, b) => a - b);

    // mots du document, pour écrire le texte réel (invisible) par-dessus l'image de chaque page
    const words = collectWords(root, scale);

    let y = 0;
    let first = true;
    while (y < canvas.height - 2) {
      let end = Math.min(canvas.height, y + pagePx);
      if (end < canvas.height) {
        const best = cuts.filter((c) => c > y + pagePx * 0.5 && c <= end).pop();
        if (best) end = best;
      }
      const slice = document.createElement('canvas');
      slice.width = canvas.width;
      slice.height = end - y;
      slice.getContext('2d')!.drawImage(canvas, 0, y, canvas.width, end - y, 0, 0, canvas.width, end - y);
      if (!first) pdf.addPage();
      pdf.addImage(slice.toDataURL('image/jpeg', 0.85), 'JPEG', MARGIN_MM, MARGIN_MM, pageW, (end - y) / pxPerMm);
      for (const w of words) {
        const cy = w.y + w.h / 2;
        if (cy < y || cy >= end) continue;
        pdf.setFont(w.family, w.style);
        pdf.setFontSize(Math.max(4, w.size * ptPerPx));
        pdf.text(w.text, MARGIN_MM + w.x / pxPerMm, MARGIN_MM + (w.y - y) / pxPerMm, { renderingMode: 'invisible', baseline: 'top' });
      }
      first = false;
      y = end;
    }
    return pdf.output('blob');
  } finally {
    host.remove();
  }
}

export const safeFileName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
