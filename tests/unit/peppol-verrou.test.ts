import { describe, expect, it } from 'vitest';
import { peppolLocked, peppolSent, type PeppolSend } from '../../src/peppolState';

const d = (state: PeppolSend['state'], test = false) => ({ peppol: { state, test, at: '2026-12-01T10:00:00.000Z' } });

describe('facture verrouillée après un envoi Peppol', () => {
  it('partie ou peut-être partie : verrouillée', () => {
    for (const s of ['envoi', 'attente', 'livree', 'echec', 'inconnue'] as const) expect(peppolLocked(d(s))).toBe(true);
  });
  it('refusée, envoi de test ou jamais envoyée : libre', () => {
    expect(peppolLocked(d('refusee'))).toBe(false);
    expect(peppolLocked(d('livree', true))).toBe(false);
    expect(peppolLocked({})).toBe(false);
  });
  it('« envoyée » seulement si elle est confiée au réseau ou livrée', () => {
    expect(peppolSent(d('attente'))).toBe(true);
    expect(peppolSent(d('inconnue'))).toBe(false);
    expect(peppolSent(d('livree', true))).toBe(false);
  });
});
