import { describe, expect, it } from 'vitest';
import { normalizePeppolId, peppolProblems, withLiveIds } from '../../src/ubl';
import type { Doc } from '../../src/types';

describe('identifiant Peppol : formats acceptés', () => {
  it('forme complète gardée, espaces et points retirés', () => {
    expect(normalizePeppolId('0208:0123456789')).toBe('0208:0123456789');
    expect(normalizePeppolId(' 0208 : 0123.456.789 ')).toBe('0208:0123456789');
    expect(normalizePeppolId('0009:12345678900012')).toBe('0009:12345678900012');
  });
  it('numéro belge tapé sans préfixe → 0208', () => {
    for (const v of ['BE0123456789', 'BE 0123.456.789', 'be0123456789', '0123456789', '123456789']) expect(normalizePeppolId(v)).toBe('0208:0123456789');
  });
  it('SIRET (14 chiffres) → 0009', () => {
    expect(normalizePeppolId('123 456 789 00012')).toBe('0009:12345678900012');
  });
  it('rien de tapé : déduit du numéro de TVA belge, jamais d\'un autre pays ni d\'un texte libre', () => {
    expect(normalizePeppolId('', 'BE 0123.456.789')).toBe('0208:0123456789');
    expect(normalizePeppolId(undefined, 'FR12345678901')).toBeUndefined();
    expect(normalizePeppolId('n/a')).toBeUndefined();
  });
});

describe('export Peppol d\'une facture figée', () => {
  const doc = {
    id: 'f1', number: 'F-2026-001', type: 'facture',
    snapshot: { company: { name: 'FABRI', vatNumber: 'BE0123456789', peppolId: '' }, client: { id: 'c1', company: 'Nicolas Fabri' }, vatRegime: 'normal' },
  } as unknown as Doc;
  it('client sans identifiant ni TVA : message clair (fiche du client, pas les Paramètres)', () => {
    const p = peppolProblems(doc);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/CLIENT « Nicolas Fabri »/);
    expect(p[0]).toMatch(/Contacts/);
  });
  it('identifiant ajouté sur la fiche du client après la facture : repris sans refaire la facture', () => {
    const d = withLiveIds(doc, { peppolId: '', vatNumber: 'BE0123456789' }, { peppolId: 'BE 0987.654.321' });
    expect(peppolProblems(d)).toEqual([]);
  });
  it('identifiant valide déjà figé : gardé tel quel', () => {
    const frozen = { ...doc, snapshot: { ...doc.snapshot, client: { id: 'c1', company: 'X', peppolId: '0208:0111111111' } } } as unknown as Doc;
    expect(withLiveIds(frozen, {}, { peppolId: '0208:0222222222' }).snapshot.client?.peppolId).toBe('0208:0111111111');
  });
});
