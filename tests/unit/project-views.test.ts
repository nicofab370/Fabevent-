import { describe, expect, it } from 'vitest';
import { endAfterStart, inView, NO_FLAGS, sortForView, statusMatches, todo } from '../../src/projectViews';
import type { ProjectStatus } from '../../src/types';

const now = '2030-06-10T12:00';
const p = (status: ProjectStatus, start: string, end: string) => ({ status, start, end });

describe('vues de la liste des projets', () => {
  const futurConfirme = p('confirme', '2030-06-20T08:00', '2030-06-21T23:00');
  const enCours = p('en_cours', '2030-06-09T08:00', '2030-06-11T23:00');
  const futurOption = p('option', '2030-07-01T08:00', '2030-07-01T23:00');
  const annule = p('annule', '2030-06-20T08:00', '2030-06-21T23:00');
  const passe = p('confirme', '2030-05-01T08:00', '2030-05-02T23:00');

  it('« En cours et à venir » : pas fini, sans annulés ni terminés', () => {
    expect([futurConfirme, enCours, futurOption, annule, passe].map((x) => inView('actifs', x, NO_FLAGS, now))).toEqual([true, true, true, false, false]);
  });
  it('« À traiter » : à confirmer, postes à pourvoir, manques à venir, ou à facturer (même passé)', () => {
    expect(inView('a_traiter', futurConfirme, NO_FLAGS, now)).toBe(false);
    expect(todo(futurOption, NO_FLAGS, now)).toEqual(['à confirmer']);
    expect(todo(futurConfirme, { openPosts: 2, shortage: 1, toInvoice: false }, now)).toEqual(['2 poste(s) à pourvoir', '1 article(s) en manque']);
    expect(todo(passe, { openPosts: 2, shortage: 0, toInvoice: true }, now)).toEqual(['à facturer']);
    expect(inView('a_traiter', annule, { openPosts: 3, shortage: 2, toInvoice: false }, now)).toBe(false);
  });
  it('« Passés » et ordre : le plus proche d\'abord pour ce qui vient, le plus récent d\'abord pour le passé', () => {
    expect(inView('passes', passe, NO_FLAGS, now)).toBe(true);
    expect(inView('passes', enCours, NO_FLAGS, now)).toBe(false);
    expect(sortForView('actifs', [futurOption, enCours, futurConfirme]).map((x) => x.status)).toEqual(['en_cours', 'confirme', 'option']);
    expect(sortForView('passes', [passe, futurOption]).map((x) => x.status)).toEqual(['option', 'confirme']);
  });
  it('filtre de statut : un statut ou un groupe', () => {
    expect(statusMatches('', 'annule')).toBe(true);
    expect(statusMatches('_attente', 'option')).toBe(true);
    expect(statusMatches('_attente', 'confirme')).toBe(false);
    expect(statusMatches('_ouverts', 'termine')).toBe(false);
    expect(statusMatches('confirme', 'confirme')).toBe(true);
  });
});

describe('nouveau projet : la fin suit le début', () => {
  const draft = { start: '2030-06-10T08:00', end: '2030-06-10T23:00' };
  it('même jour au soir', () => {
    expect(endAfterStart(draft, '2030-06-14T09:00')).toBe('2030-06-14T23:00');
    expect(endAfterStart({ ...draft, end: '2030-06-10T20:00' }, '2030-06-14T09:00')).toBe('2030-06-14T20:00');
  });
  it('fin sur un autre jour gardée, sauf si elle est avant le début ; projet existant non touché', () => {
    expect(endAfterStart({ ...draft, end: '2030-06-20T18:00' }, '2030-06-12T08:00')).toBe('2030-06-20T18:00');
    expect(endAfterStart({ ...draft, end: '2030-06-12T18:00' }, '2030-06-14T08:00')).toBe('2030-06-14T23:00');
    expect(endAfterStart({ ...draft, id: 'x' }, '2030-06-14T09:00')).toBe('2030-06-10T23:00');
    expect(endAfterStart(draft, '2030-06-14T23:30')).toBe('2030-06-14T23:59');
  });
});
