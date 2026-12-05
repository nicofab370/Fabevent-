import { describe, expect, it } from 'vitest';
import { NO_CATEGORY, categoryLabel, categoryTree, inCategory, mainCategories, subCategories, topCategory } from '../../src/categories';

const cats = [
  { id: 'son', name: 'Son' }, { id: 'lum', name: 'Lumière' },
  { id: 'micro', name: 'Micro', parentId: 'son' }, { id: 'console', name: 'Console', parentId: 'son' },
  { id: 'orphan', name: 'Orpheline', parentId: 'disparue' },
];

describe('catégories et sous-catégories', () => {
  it('arbre : principales triées, sous-catégories sous leur parent', () => {
    expect(categoryTree(cats).map((x) => x.label)).toEqual(['Lumière', 'Orpheline', 'Son', 'Son › Console', 'Son › Micro']);
  });
  it('libellé complet', () => {
    expect(categoryLabel(cats, 'micro')).toBe('Son › Micro');
    expect(categoryLabel(cats, 'son')).toBe('Son');
    expect(categoryLabel(cats, undefined)).toBe('');
  });
  it('filtrer sur une catégorie principale inclut ses sous-catégories', () => {
    expect(inCategory(cats, 'micro', 'son')).toBe(true);
    expect(inCategory(cats, 'son', 'son')).toBe(true);
    expect(inCategory(cats, 'micro', 'micro')).toBe(true);
    expect(inCategory(cats, 'son', 'micro')).toBe(false);
    expect(inCategory(cats, 'lum', 'son')).toBe(false);
    expect(inCategory(cats, undefined, '')).toBe(true);
  });
});

import { categoryLetter } from '../../src/codegen';
describe('lettre des sous-catégories', () => {
  it('reprend la lettre de la catégorie principale', () => {
    const all = [{ id: 'son', name: 'Son', letter: 'S' }, { id: 'micro', name: 'Micro', parentId: 'son' }, { id: 'hp', name: 'Haut-parleurs', parentId: 'son', letter: 'HP' }];
    expect(categoryLetter(all[1], all)).toBe('S');
    expect(categoryLetter(all[2], all)).toBe('HP');
    expect(categoryLetter({ id: 'hf', name: 'Sans fil', parentId: 'micro' }, all)).toBe('S'); // trois niveaux
  });
});

describe('filtre robuste aux catégories importées', () => {
  // deux « Son » (deux imports ou deux appareils), un troisième niveau, un article sans catégorie
  const cats = [
    { id: 's1', name: 'Son' }, { id: 's2', name: 'son' },
    { id: 'm1', name: 'Micro', parentId: 's1' }, { id: 'm2', name: 'Micro', parentId: 's2' },
    { id: 'hf', name: 'Sans fil', parentId: 'm1' },
  ];
  it('les doublons de nom filtrent ensemble', () => {
    expect(inCategory(cats, 'm2', 's1')).toBe(true);
    expect(inCategory(cats, 'm2', 'm1')).toBe(true);
    expect(inCategory(cats, 's2', 's1')).toBe(true);
    expect(inCategory(cats, 'm2', 's1', true)).toBe(false);
    expect(mainCategories(cats, true).map((c) => c.id)).toEqual(['s1']);
    expect(subCategories(cats, 's1', true).map((c) => c.name)).toEqual(['Micro']);
    expect(subCategories(cats, 'm2', true).map((c) => c.name)).toEqual(['Sans fil']); // sous le doublon aussi
  });
  it('autant de niveaux qu\'on veut : chemin complet, filtre à chaque niveau', () => {
    const deep = [...cats, { id: 'main', name: 'Main', parentId: 'hf' }];
    expect(mainCategories(deep).some((c) => c.id === 'hf')).toBe(false);
    expect(categoryLabel(deep, 'main')).toBe('Son › Micro › Sans fil › Main');
    expect(topCategory(deep, 'main')?.id).toBe('s1');
    for (const f of ['s1', 's2', 'm1', 'm2', 'hf', 'main']) expect(inCategory(deep, 'main', f), f).toBe(true);
    expect(inCategory(deep, 'hf', 'main')).toBe(false);
    expect(categoryTree(deep, true).map((x) => `${x.depth}:${x.label}`)).toEqual(['0:Son', '1:Son › Micro', '2:Son › Micro › Sans fil', '3:Son › Micro › Sans fil › Main']);
  });
  it('boucle (A sous B sous A) : pas de blocage', () => {
    const loop = [{ id: 'a', name: 'A', parentId: 'b' }, { id: 'b', name: 'B', parentId: 'a' }];
    expect(categoryLabel(loop, 'a')).toBe('B › A');
    expect(inCategory(loop, 'a', 'b')).toBe(true);
  });
  it('« Sans catégorie » : aucune ou supprimée', () => {
    expect(inCategory(cats, undefined, NO_CATEGORY)).toBe(true);
    expect(inCategory(cats, 'disparue', NO_CATEGORY)).toBe(true);
    expect(inCategory(cats, 'm1', NO_CATEGORY)).toBe(false);
  });
});

describe('ordre des catégories choisi à la main', () => {
  it('l’ordre choisi passe avant l’ordre alphabétique, à chaque niveau ; monter / descendre parmi les voisines', async () => {
    const { categoryTree, moveCategory } = await import('../../src/categories');
    const cats = [
      { id: 'son', name: 'Son' }, { id: 'lum', name: 'Lumière' }, { id: 'vid', name: 'Vidéo' },
      { id: 'mic', name: 'Micro', parentId: 'son' }, { id: 'dif', name: 'Diffusion', parentId: 'son' },
      { id: 'hf', name: 'Sans fil', parentId: 'mic' }, { id: 'fil', name: 'Filaire', parentId: 'mic' },
    ];
    expect(categoryTree(cats).map((x) => x.label)).toEqual(['Lumière', 'Son', 'Son › Diffusion', 'Son › Micro', 'Son › Micro › Filaire', 'Son › Micro › Sans fil', 'Vidéo']);
    // Son en premier
    let next = cats.map((c) => ({ ...c, order: Object.fromEntries(moveCategory(cats, 'son', -1))[c.id] as number | undefined }));
    expect(categoryTree(next).map((x) => x.cat.id).filter((id) => ['son', 'lum', 'vid'].includes(id))).toEqual(['son', 'lum', 'vid']);
    // sous-sous-catégorie : Sans fil avant Filaire
    const o = Object.fromEntries(moveCategory(next, 'hf', -1));
    next = next.map((c) => (c.id in o ? { ...c, order: o[c.id] } : c));
    expect(categoryTree(next).filter((x) => x.depth === 2).map((x) => x.cat.name)).toEqual(['Sans fil', 'Filaire']);
    expect(moveCategory(next, 'son', -1)).toEqual([]); // déjà en haut
  });
});
