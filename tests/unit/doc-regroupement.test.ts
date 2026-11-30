import { describe, expect, it } from 'vitest';
import { arrangeLines } from '../../src/components/DocRender';

const L = (name: string, o: { category?: string; catSort?: number; group?: string; groupSort?: number; kid?: boolean } = {}) =>
  ({ name, qty: 1, unitPrice: 0, days: 1, factor: 1, discount: 0, total: 0, ...o });

describe('Documents : matériel regroupé dans chaque sous-projet', () => {
  const lines = [
    L('Lyre', { category: 'Lumière', catSort: 2, group: 'Scène' }),
    L('Micro', { category: 'Son › Micro', catSort: 5, group: 'Scène' }),
    L('Pack son', { category: 'Son', catSort: 4, group: 'Façade' }),
    L('Enceinte', { category: 'Son › Diffusion', catSort: 6, kid: true }),
    L('PAR', { category: 'Lumière', catSort: 2, group: 'Façade' }),
    L('Divers'),
  ];
  it('par catégorie : ordre de l’arbre, un titre par catégorie, kits gardés avec leur contenu', () => {
    const r = arrangeLines(lines, 'categorie');
    expect(r.map((x) => x.l.name)).toEqual(['Lyre', 'PAR', 'Pack son', 'Enceinte', 'Micro', 'Divers']);
    expect(r.filter((x) => x.head).map((x) => x.head)).toEqual(['Lumière', 'Son', 'Son › Micro', 'Autres']);
  });
  it('par groupe : groupes dans l’ordre d’apparition, plus de titres répétés', () => {
    const r = arrangeLines(lines, 'groupe');
    expect(r.map((x) => x.l.name)).toEqual(['Lyre', 'Micro', 'Pack son', 'Enceinte', 'PAR', 'Divers']);
    expect(r.filter((x) => x.head).map((x) => x.head)).toEqual(['Scène', 'Façade', 'Autres']);
  });
  it('par groupe : ordre des groupes de la page Équipement du projet, sans groupe à la fin', () => {
    const r = arrangeLines([
      L('Sans', {}), L('Lyre', { group: 'Lumière', groupSort: 1 }), L('Micro', { group: 'Son', groupSort: 0 }),
      L('Kit', { kid: true }), L('PAR', { group: 'Lumière', groupSort: 1 }),
    ], 'groupe');
    expect(r.map((x) => x.l.name)).toEqual(['Micro', 'Kit', 'Lyre', 'PAR', 'Sans']);
    expect(r.filter((x) => x.head).map((x) => x.head)).toEqual(['Son', 'Lumière', 'Autres']);
  });
  it('ancien document sans catégorie : regroupé par groupe', () => {
    const r = arrangeLines([L('A', { group: 'X' }), L('B', { group: 'Y' }), L('C', { group: 'X' })], 'categorie');
    expect(r.map((x) => x.l.name)).toEqual(['A', 'C', 'B']);
  });
  it('ordre du projet : inchangé', () => {
    expect(arrangeLines(lines, 'aucun').map((x) => x.l.name)).toEqual(lines.map((l) => l.name));
  });
});
