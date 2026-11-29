import { describe, expect, it } from 'vitest';
import { crewAmount, crewCostProfile, crewCostShown, fmtHours, functionRate } from '../../src/utils';

const s = { overtimeAfter: 10, overtimeRate: 50 };
const jour = (start: string, end: string) => ({ start, end, rate: 400 });
const heure = (start: string, end: string) => ({ start, end, rate: 50, rateUnit: 'heure' as const });

describe('coût du technicien', () => {
  it('seulement un prix horaire : compté à l’heure même sur un poste à la journée', () => {
    const p = crewCostProfile({}, { hourlyCost: 30 });
    const a = crewAmount(jour('2026-12-10T10:00', '2026-12-10T22:00'), s, 0, p);
    expect(a.cost).toBe(10 * 30 + 2 * 30 * 1.5);
    expect(a.costOvertime).toBe(2);
    expect(a.billed).toBe(400 + 2 * 40 * 1.5); // forfait + 2 h sup. client au tarif horaire (400/10), majorées
  });
  it('poste à la journée à cheval sur minuit (≤ 24 h) : une seule journée facturée et payée', () => {
    const a = crewAmount(jour('2026-12-10T22:00', '2026-12-11T08:00'), s, 0, crewCostProfile({}, { costRate: 300 }));
    expect(a).toMatchObject({ unit: 'jour', qty: 1, billed: 400, cost: 300, worked: 10, overtime: 0 });
  });
  it('heures sup. facturées au client aussi sur un poste à la journée', () => {
    const a = crewAmount(jour('2026-12-10T10:00', '2026-12-10T23:00'), s, 0, {});
    expect(a.overtime).toBe(3);
    expect(a.billed).toBe(400 + 3 * 40 * 1.5);
    const multi = crewAmount(jour('2026-12-10T08:00', '2026-12-12T18:00'), s, 0, {});
    expect(multi).toMatchObject({ qty: 3, overtime: 0, billed: 1200 });
  });
  it('tarif horaire : celui du catalogue, sinon celui de la personne', () => {
    expect(functionRate('Technicien', 'heure', [{ name: 'Technicien', dayRate: 400, hourRate: 52 }])).toBe(52);
    expect(functionRate('Technicien', 'heure', [{ name: 'Technicien', dayRate: 400 }], { hourlyRate: 45 })).toBe(45);
  });
  it('seulement un forfait : heures sup. = forfait ÷ heures du forfait, majorées', () => {
    const p = crewCostProfile({}, { costRate: 300 });
    expect(crewAmount(jour('2026-12-10T10:00', '2026-12-10T22:00'), s, 0, p).cost).toBe(300 + 2 * 30 * 1.5);
    expect(crewAmount(jour('2026-12-10T10:00', '2026-12-10T18:00'), s, 0, p).cost).toBe(300);
  });
  it('forfait sur un autre nombre d’heures que 10', () => {
    const p = crewCostProfile({}, { costRate: 300, dayHours: 8 });
    const a = crewAmount(jour('2026-12-10T10:00', '2026-12-10T22:00'), s, 0, p);
    expect(a.costOvertime).toBe(4);
    expect(a.cost).toBe(300 + 4 * 37.5 * 1.5);
    const h = crewCostProfile({}, { hourlyCost: 30, dayHours: 12 });
    expect(crewAmount(jour('2026-12-10T10:00', '2026-12-10T22:00'), s, 0, h).cost).toBe(12 * 30);
  });
  it('forfait seul sur un poste à l’heure : un forfait par journée de service, plus les heures sup.', () => {
    const p = crewCostProfile({}, { costRate: 300 });
    expect(crewAmount(heure('2026-12-10T14:00', '2026-12-10T20:00'), s, 0, p).cost).toBe(300);
    expect(crewAmount(heure('2026-12-10T10:00', '2026-12-10T23:00'), s, 0, p).cost).toBe(300 + 3 * 30 * 1.5);
  });
  it('forfait et prix horaire : forfait à la journée, prix horaire pour les postes à l’heure et les heures sup.', () => {
    const p = crewCostProfile({}, { costRate: 300, hourlyCost: 40 });
    expect(crewAmount(jour('2026-12-10T10:00', '2026-12-10T22:00'), s, 0, p).cost).toBe(300 + 2 * 40 * 1.5);
    expect(crewAmount(heure('2026-12-10T10:00', '2026-12-10T22:00'), s, 0, p).cost).toBe(10 * 40 + 2 * 40 * 1.5);
  });
  it('heures prestées : durée réelle, ou même horaire chaque jour sur plusieurs jours, trajet compris', () => {
    expect(crewAmount(jour('2026-12-10T10:00', '2026-12-10T22:00'), s, 0, {}).worked).toBe(12);
    const multi = crewAmount(jour('2026-12-10T08:00', '2026-12-12T18:00'), s, 0, {});
    expect(multi).toMatchObject({ worked: 30, estimated: true, costOvertime: 0 });
    expect(crewAmount({ ...jour('2026-12-10T10:00', '2026-12-10T18:00'), travel: true }, s, 30, {}).worked).toBe(9);
    expect(crewAmount(heure('2026-12-10T14:00', '2026-12-11T01:00'), s, 0, {}).worked).toBe(11);
  });
  it('plusieurs jours à la journée : pas d’heures sup. inventées', () => {
    expect(crewAmount(jour('2026-12-10T08:00', '2026-12-12T18:00'), s, 0, crewCostProfile({}, { costRate: 300 })).cost).toBe(900);
    expect(crewAmount(jour('2026-12-10T08:00', '2026-12-12T18:00'), s, 0, crewCostProfile({}, { hourlyCost: 30 })).cost).toBe(3 * 10 * 30);
  });
  it('tarif propre à la fonction et coût saisi à la main avec son unité', () => {
    const person = { costRate: 300, hourlyCost: 40, rates: [{ function: 'Technicien vidéo', hourCost: 55 }] };
    expect(crewCostProfile({ function: 'technicien vidéo' }, person)).toEqual({ day: undefined, hour: 55, dayHours: undefined });
    const manual = crewAmount({ ...jour('2026-12-10T10:00', '2026-12-10T18:00'), cost: 35, costUnit: 'heure' as const }, s, 0, crewCostProfile({}, person));
    expect(manual.cost).toBe(8 * 35);
    expect(crewCostShown({ rateUnit: 'jour' }, { hour: 30 })).toEqual({ value: 30, unit: 'heure' });
    expect(crewCostShown({ rateUnit: 'heure' }, { day: 300 })).toEqual({ value: 300, unit: 'jour' });
  });
});

describe('affichage des heures', () => {
  it('12 h, 12 h 30, 24 min', () => {
    expect(fmtHours(12)).toBe('12 h');
    expect(fmtHours(12.5)).toBe('12 h 30');
    expect(fmtHours(0.4)).toBe('24 min');
    expect(fmtHours(9.999)).toBe('10 h');
  });
});
