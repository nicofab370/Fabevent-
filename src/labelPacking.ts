/*
 * Imposition sur A4 : étiquettes de tailles mélangées rangées sur le moins de pages possible (papier normal découpé).
 * CONTRAT (agent B implémente) : les signatures ne changent pas.
 */
import type { LabelQueueItem, LabelTemplate } from './labelTemplates';

/** une étiquette à placer (taille réelle en mm) */
export interface PackItem { id: string; w: number; h: number }
/** position sur la page (mm depuis le coin haut gauche) ; rot = tournée d'un quart de tour ; scale < 1 = réduite pour tenir */
export interface Placement { id: string; x: number; y: number; w: number; h: number; rot: boolean; scale: number }
export interface PackOptions { pageW?: number; pageH?: number; margin?: number; gap?: number; allowRotate?: boolean }
export const A4_PACK: Required<PackOptions> = { pageW: 210, pageH: 297, margin: 5, gap: 0, allowRotate: true };

/** range les étiquettes (pages dans l'ordre) ; une étiquette plus grande que la zone imprimable est réduite pour tenir */
export function packLabels(items: PackItem[], opts: PackOptions = {}): Placement[][] {
  const o = { ...A4_PACK, ...opts };
  return items.map((i) => [{ id: i.id, x: o.margin, y: o.margin, w: i.w, h: i.h, rot: false, scale: 1 }]);
}

/** document HTML complet à imprimer : pages A4, étiquettes placées, traits de coupe */
export function packedSheetHtml(
  queue: LabelQueueItem[], templates: LabelTemplate[], company: string,
  opts: { qrPayload?: (code: string) => string; logo?: string; brandLogos?: Record<string, string>; cutMarks?: boolean } = {},
): { html: string; pages: number } {
  void queue; void templates; void company; void opts;
  return { html: '<!doctype html><html><body></body></html>', pages: 0 };
}
