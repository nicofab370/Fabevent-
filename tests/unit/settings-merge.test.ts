import { describe, expect, it } from 'vitest';
import { merge3 } from '../../src/settingsMerge';

const base = { company: { name: 'Fab', email: 'a@b.be' }, counters: { 'F-2026': 4 }, presta: { homeAddress: 'Rue 1', defaultRules: { hourlyRate: 40 } } };

describe('fusion des paramètres', () => {
  it('une vieille copie (numéro pris) ne supprime pas les règles générales réglées ailleurs', () => {
    const mine = { ...base, counters: { 'F-2026': 5 } };
    const theirs = { ...base, presta: { ...base.presta, defaultRules: { hourlyRate: 45, mealAllowance: 15 } } };
    const r = merge3(base, mine, theirs);
    expect(r.presta.defaultRules).toEqual({ hourlyRate: 45, mealAllowance: 15 });
    expect(r.counters['F-2026']).toBe(5);
  });
  it('sans base, une copie sans règles générales ne les efface pas', () => {
    const mine = { company: base.company, counters: { 'F-2026': 6 }, presta: { homeAddress: 'Rue 1' } };
    const r = merge3(undefined, mine, base);
    expect(r.presta.defaultRules).toEqual({ hourlyRate: 40 });
    expect(r.counters['F-2026']).toBe(6);
  });
  it('mes changements et ceux de l’autre appareil sont gardés tous les deux', () => {
    const mine = { ...base, company: { ...base.company, name: 'FabEvent' } };
    const theirs = { ...base, presta: { ...base.presta, homeAddress: 'Rue 2' } };
    const r = merge3(base, mine, theirs);
    expect(r.company.name).toBe('FabEvent');
    expect(r.presta.homeAddress).toBe('Rue 2');
  });
  it('une suppression volontaire est respectée, les compteurs ne reculent pas', () => {
    const mine = { ...base, presta: { homeAddress: 'Rue 1' }, counters: { 'F-2026': 4 } };
    const theirs = { ...base, counters: { 'F-2026': 9 } };
    const r = merge3(base, mine, theirs);
    expect(r.presta).toEqual({ homeAddress: 'Rue 1' });
    expect(r.counters['F-2026']).toBe(9);
  });
});
