/*
 * Pictogrammes de manutention pour les étiquettes (flight cases) : dessins SVG originaux, une couleur.
 * CONTRAT (agent C remplit les dessins) : la liste des identifiants et les signatures ne changent pas.
 */
export type PictoId =
  | 'fragile' | 'haut' | 'ne-pas-empiler' | 'poids' | 'deux-personnes' | 'electricite' | 'pluie' | 'chaleur'
  | 'roulettes' | 'ne-pas-renverser' | 'son' | 'lumiere' | 'video' | 'cable' | 'structure';

export const PICTO_LABELS: Record<PictoId, string> = {
  fragile: 'Fragile', haut: 'Haut ↑', 'ne-pas-empiler': 'Ne pas empiler', poids: 'Lourd', 'deux-personnes': 'Porter à deux',
  electricite: 'Électricité', pluie: 'Protéger de la pluie', chaleur: 'Craint la chaleur', roulettes: 'Sur roulettes',
  'ne-pas-renverser': 'Ne pas renverser', son: 'Son', lumiere: 'Lumière', video: 'Vidéo', cable: 'Câbles', structure: 'Structure',
};
export const PICTO_IDS = Object.keys(PICTO_LABELS) as PictoId[];

/** SVG du picto (viewBox 0 0 100 100, largeur/hauteur 100 %), dans la couleur donnée (défaut noir). */
export function pictoSvg(id: PictoId, color = '#000'): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%"><rect x="5" y="5" width="90" height="90" fill="none" stroke="${color}" stroke-width="6"/><text x="50" y="58" font-size="14" text-anchor="middle" fill="${color}">${id}</text></svg>`;
}
