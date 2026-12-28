import { describe, expect, it } from 'vitest';
import { counterOf, defaultSettings } from '../../src/db';
import type { Settings } from '../../src/types';

describe('numérotation : compteur d’un numéro', () => {
  const s: Settings = { ...defaultSettings, numberSeries: [
    { id: 'a', name: 'Événementiel', prefix: 'EV-2026-', next: 1, types: ['facture'] },
    { id: 'b', name: 'Tech', prefix: 'EV-2026-T', next: 1, types: ['facture'] },
  ] };
  it('numéro habituel F-année-n°', () => expect(counterOf('F-2026-012', s)).toEqual({ key: 'F-2026', n: 12 }));
  it('série : le préfixe le plus long gagne', () => {
    expect(counterOf('EV-2026-007', s)).toEqual({ key: 'S-a', n: 7 });
    expect(counterOf('EV-2026-T015', s)).toEqual({ key: 'S-b', n: 15 });
  });
  it('numéro libre : aucun compteur', () => expect(counterOf('FACT/2026/7b', s)).toBeNull());
});
