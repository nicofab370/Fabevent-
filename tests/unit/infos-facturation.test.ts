import { describe, expect, it } from 'vitest';
import { billingGaps, isProClient } from '../../src/billingInfo';
import type { Contact } from '../../src/types';

const c = (x: Partial<Contact>): Contact => ({ id: 'c', createdAt: '', updatedAt: '', type: 'client', company: 'Client', ...x } as Contact);
const full = { address: 'Rue du Fond 32', postalCode: '5081', city: 'La Bruyère', vatNumber: 'BE0417.497.106' };

describe('infos de facturation d’un client professionnel', () => {
  it('pro : choix de la fiche, sinon TVA, n° d’entreprise, Peppol ou forme juridique', () => {
    expect(isProClient(c({ company: 'Fortyeight SRL' }))).toBe(true);
    expect(isProClient(c({ company: 'Événements ASBL' }))).toBe(true);
    expect(isProClient(c({ company: 'Jean Dupont' }))).toBe(false);
    expect(isProClient(c({ company: 'Jean Dupont', vatNumber: 'BE0417497106' }))).toBe(true);
    expect(isProClient(c({ company: 'Agence X', siret: '0417497106' }))).toBe(true);
    expect(isProClient(c({ company: 'Fortyeight SRL', clientKind: 'particulier' }))).toBe(false);
    expect(isProClient(c({ company: 'Jean Dupont', clientKind: 'pro' }))).toBe(true);
    // « sa » au milieu d'un mot n'est pas une forme juridique
    expect(isProClient(c({ company: 'Salsa Lisa' }))).toBe(false);
  });
  it('pro complet : rien ne manque ; particulier : jamais rien', () => {
    expect(billingGaps(c({ company: 'Fortyeight SRL', ...full }))).toEqual([]);
    expect(billingGaps(c({ company: 'Jean Dupont' }))).toEqual([]);
  });
  it('pro incomplet : adresse, code postal, ville, n° de TVA', () => {
    expect(billingGaps(c({ company: 'Fortyeight SRL' })).map((g) => g.field)).toEqual(['address', 'postalCode', 'city', 'vatNumber']);
  });
  it('n° de TVA belge invalide (modulo 97) ; client hors UE sans TVA accepté', () => {
    expect(billingGaps(c({ company: 'X SRL', ...full, vatNumber: 'BE0417.497.107' }))).toMatchObject([{ field: 'vatNumber', text: expect.stringMatching(/invalide/) }]);
    expect(billingGaps(c({ company: 'X Ltd', ...full, vatNumber: 'GB123456789', country: 'UK' }))).toEqual([]);
    expect(billingGaps(c({ company: 'X Inc', ...full, vatNumber: undefined, vatRegime: 'hors_ue', country: 'US' }))).toEqual([]);
  });
});
