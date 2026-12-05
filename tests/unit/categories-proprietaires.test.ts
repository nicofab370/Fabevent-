import { describe, expect, it } from 'vitest';
import { planOwnerCategories, topOf } from '../../src/categoryOwners';
import type { Category } from '../../src/types';

const c = (id: string, name: string, parentId?: string, extra: Partial<Category> = {}) => ({ id, name, parentId, ...extra }) as Category;
// comme un import Rentman : le propriétaire en catégorie principale
const cats = [
  c('miil', 'MiiL'), c('m-son', 'Son', 'miil'), c('m-micro', 'micro', 'm-son'), c('m-hf', 'HF', 'm-micro'), c('m-light', 'Light', 'miil', { letter: 'L' }),
  c('fab', 'Fabri'), c('f-son', 'Son', 'fab'), c('f-micro', 'Micro', 'f-son'), c('f-console', 'Console', 'f-son'), c('f-light', 'Light', 'fab'),
  c('f-video', 'Vidéo', 'fab', { ledger: 'L1' }),
  c('video', 'Video'), c('light', 'light'), c('presta', 'Prestation NICO'),
];

describe('catégories principales → propriétaires', () => {
  it('retire MiiL et Fabri et réunit les sous-catégories par nom (accents, majuscules)', () => {
    const p = planOwnerCategories(cats, ['miil', 'fab']);
    expect(new Set(p.removed)).toEqual(new Set(['miil', 'fab', 'm-light', 'f-son', 'f-micro', 'f-light', 'f-video']));
    // MiiL › Son devient « Son » principal ; Fabri › Son s'y fusionne, avec Micro
    expect(p.updates.find((u) => u.id === 'm-son')?.parentId).toBeUndefined();
    expect(p.remap.get('f-son')).toBe('m-son');
    expect(p.remap.get('f-micro')).toBe('m-micro');
    expect(p.updates.find((u) => u.id === 'f-console')?.parentId).toBe('m-son');
    // Light → « light » déjà principale, avec la lettre reprise
    expect(p.remap.get('m-light')).toBe('light');
    expect(p.remap.get('f-light')).toBe('light');
    expect(p.updates.find((u) => u.id === 'light')?.letter).toBe('L');
    // Vidéo → Video, compte comptable repris
    expect(p.remap.get('f-video')).toBe('video');
    expect(p.updates.find((u) => u.id === 'video')?.ledger).toBe('L1');
    // le matériel rangé directement dans MiiL passe sans catégorie ; les autres catégories ne bougent pas
    expect(p.remap.get('miil')).toBeUndefined();
    expect(p.remap.has('miil')).toBe(true);
    expect(p.removed).not.toContain('presta');
    expect(p.removed).not.toContain('m-hf');
  });

  it('catégorie principale d’origine d’un article', () => {
    expect(topOf(cats, 'm-hf')).toBe('miil');
    expect(topOf(cats, 'f-console')).toBe('fab');
    expect(topOf(cats, undefined)).toBeUndefined();
  });
});
