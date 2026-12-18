import { describe, expect, it } from 'vitest';
import { AUTO_STAMP, companyJob, groupCompanyEvents, isUnavailability, jobKey, phaseOf, planAgendaSync, type AgendaSyncOptions, type CompanyFeed } from '../../src/agendaSync';
import type { AgendaEvent } from '../../src/ics';
import type { Contact, Prestation } from '../../src/types';
import { stillDone } from '../../src/sync';

/* Agendas des sociétés : intitulé et horaires exacts, étapes regroupées, indisponibilités ignorées, jamais de doublon. */

const t = '2026-01-01T00:00:00.000Z';
const at = new Date('2026-11-01T12:00');
const win = { from: '2026-10-01', to: '2027-06-01' };
const ev = (uid: string, extra: Partial<AgendaEvent> = {}): AgendaEvent => ({
  uid, title: 'Job', location: '', description: '', start: '2026-12-12T08:00', end: '2026-12-12T18:00', allDay: false, stamp: 's1', ...extra,
});
const sono: Contact = { id: 'sono', createdAt: t, updatedAt: t, type: 'client', company: 'Sono Concept' };
const opts = (companies: CompanyFeed[], extra: Partial<AgendaSyncOptions> = {}): AgendaSyncOptions => ({ mode: 'jobs', contacts: [sono], at, companies, ...extra });
function run(base: Prestation[], own: AgendaEvent[], o: AgendaSyncOptions) {
  const plan = planAgendaSync(base, own, win, t, o);
  const byId = new Map(base.map((p) => [p.id, p]));
  for (const p of plan.put) byId.set(p.id, p);
  for (const id of plan.remove) byId.delete(id);
  // retirées = masquées (removed), pas effacées : la vue ne montre que les visibles
  return { plan, base: [...byId.values()].filter((p) => !p.removed), all: [...byId.values()] };
}
const feed = (events: AgendaEvent[]): CompanyFeed => ({ id: 'f1', contactId: 'sono', events });
const days = (p: Prestation) => p.days.map((d) => [d.date, d.start, d.end, d.label]);

describe('agendas des sociétés', () => {
  it('reconnaît indisponibilités et étapes', () => {
    expect(isUnavailability({ title: 'Indispo' })).toBe(true);
    expect(isUnavailability({ title: 'Nicolas – pas dispo' })).toBe(true);
    expect(isUnavailability({ title: 'Niet beschikbaar' })).toBe(true);
    expect(isUnavailability({ title: 'Festival Off-Shore' })).toBe(false);
    expect(isUnavailability({ title: 'Montage Forest National' })).toBe(false);
    expect(phaseOf('Démontage – Forest National')).toBe('Démontage');
    expect(phaseOf('MONTAGE Forest National')).toBe('Montage');
    expect(jobKey('Montage – Forest National (J1)')).toBe(jobKey('Forest National - Show'));
  });

  it('montage, presta et démontage d’un même job = une seule presta, horaires exacts par jour', () => {
    const evs = [
      ev('m', { title: 'Montage - Gala Delta', start: '2026-12-10T08:00', end: '2026-12-10T19:00', location: 'Tour & Taxis' }),
      ev('p', { title: 'Gala Delta', start: '2026-12-11T14:00', end: '2026-12-12T02:00' }),
      ev('d', { title: 'Démontage - Gala Delta', start: '2026-12-12T09:00', end: '2026-12-12T13:00' }),
      ev('x', { title: 'Indisponible', start: '2026-12-15T00:00', end: '2026-12-15T23:59', allDay: true }),
      ev('o', { title: 'Autre job', start: '2026-12-20T07:00', end: '2026-12-20T17:30' }),
    ];
    expect(groupCompanyEvents(evs.filter((e) => !isUnavailability(e))).map((g) => g.map((e) => e.uid))).toEqual([['m', 'p', 'd'], ['o']]);
    const r = run([], [], opts([feed(evs)]));
    expect(r.base).toHaveLength(2);
    const gala = r.base.find((p) => p.title === 'Gala Delta')!;
    expect(gala).toMatchObject({ contactId: 'sono', status: 'planifiee', location: 'Tour & Taxis', agendaCompany: 'f1' });
    expect(days(gala)).toEqual([
      ['2026-12-10', '08:00', '19:00', 'Montage'],
      ['2026-12-11', '14:00', '02:00', undefined],
      ['2026-12-12', '09:00', '13:00', 'Démontage'],
    ]);
    // relu : rien ne bouge, aucun doublon
    const again = run(r.base, [], opts([feed(evs)]));
    expect(again.plan).toMatchObject({ added: 0, updated: 0, removed: 0, put: [] });
    expect(again.base).toHaveLength(2);
  });

  it('étape saisie à la main : gardée quand l’agenda de la société est relu', () => {
    const evs = [ev('m', { title: 'Montage - Gala', start: '2026-12-10T08:00', end: '2026-12-10T19:00' }), ev('p', { title: 'Gala', start: '2026-12-11T14:00', end: '2026-12-11T23:00' })];
    const first = companyJob(feed(evs), evs);
    const keep = first.days.map((d) => (d.date === '2026-12-11' ? { ...d, label: 'Répétition', labelManual: true } : d));
    expect(companyJob(feed(evs), evs, keep).days.map((d) => [d.date, d.label])).toEqual([['2026-12-10', 'Montage'], ['2026-12-11', 'Répétition']]);
    // étape de l'agenda remplacée à la main
    const over = first.days.map((d) => (d.date === '2026-12-10' ? { ...d, label: 'Pré-montage', labelManual: true } : d));
    expect(companyJob(feed(evs), evs, over).days.map((d) => d.label)).toEqual(['Pré-montage', undefined]);
  });

  it('mon agenda (job sur plusieurs jours) + agenda de la société = une seule presta, avec l’intitulé et les horaires de la société', () => {
    const mine = [ev('own', { title: 'Sono Concept', start: '2026-12-10T00:00', end: '2026-12-12T23:59', allDay: true }), ev('dentist', { title: 'Dentiste', start: '2026-12-11T08:00', end: '2026-12-11T09:00' })];
    // d'abord mon agenda seul, puis l'agenda de la société arrive
    const a = run([], mine, opts([], { ownRead: true }));
    expect(a.base.filter((p) => p.title === 'Sono Concept')).toHaveLength(1);
    const co = [ev('c1', { title: 'Expo Bois — montage', start: '2026-12-10T07:00', end: '2026-12-10T18:00' }), ev('c2', { title: 'Expo Bois', start: '2026-12-11T09:00', end: '2026-12-11T20:00' })];
    const b = run(a.base, mine, opts([feed(co)]));
    const jobs = b.base.filter((p) => p.contactId === 'sono');
    expect(jobs).toHaveLength(1);
    expect(jobs[0].title).toBe('Expo Bois');
    expect(days(jobs[0]).map((d) => d.slice(0, 3))).toEqual([['2026-12-10', '07:00', '18:00'], ['2026-12-11', '09:00', '20:00']]);
    expect(b.base.some((p) => p.title === 'Dentiste')).toBe(true);
    // relu 3 fois, dans un sens ou dans l'autre : toujours une seule presta
    let c = b;
    for (let i = 0; i < 3; i++) c = run(c.base, mine, opts([feed(co)]));
    expect(c.base.filter((p) => p.contactId === 'sono')).toHaveLength(1);
    expect(c.plan.added).toBe(0);
    // agenda de la société d'abord, puis le mien : pareil
    const d = run(run([], [], opts([feed(co)])).base, mine, opts([feed(co)]));
    expect(d.base.filter((p) => p.contactId === 'sono')).toHaveLength(1);
  });

  it('presta encodée à la main : l’agenda de la société la complète au lieu d’en créer une autre', () => {
    const manual: Prestation = { id: 'm1', createdAt: t, updatedAt: t, contactId: 'sono', title: 'Expo', start: '2026-12-11T08:00', end: '2026-12-11T18:00', days: [{ id: 'd', date: '2026-12-11', trips: 2 }], status: 'planifiee', source: 'manuel' };
    const r = run([manual], [], opts([feed([ev('c2', { title: 'Expo Bois', start: '2026-12-11T09:00', end: '2026-12-11T20:00' })])]));
    expect(r.base).toHaveLength(1);
    expect(r.base[0]).toMatchObject({ id: 'm1', title: 'Expo Bois' });
    expect(r.base[0].days[0]).toMatchObject({ id: 'd', start: '09:00', end: '20:00', trips: 2 });
  });

  it('doublons déjà présents (deux appareils ont importé le même événement) : un seul gardé', () => {
    const p = (id: string, extra: Partial<Prestation> = {}): Prestation => ({ id, createdAt: t, updatedAt: t, title: 'X', start: '2026-12-12T08:00', end: '2026-12-12T18:00', days: [], status: 'planifiee', source: 'agenda', agendaUid: 'e1', agendaAuto: true, contactId: 'sono', ...extra });
    const r = run([p('a'), p('b', { agendaAuto: undefined, updatedAt: '2026-02-01T00:00:00.000Z' })], [ev('e1')], opts([]));
    expect(r.base.map((x) => x.id)).toEqual(['b']);
    // une presta validée n'est jamais supprimée
    const v = run([p('a', { status: 'completee' }), p('b')], [ev('e1')], opts([]));
    expect(v.base.map((x) => x.id)).toEqual(['a']);
  });

  it('même identifiant sur deux appareils : la même presta, pas deux', () => {
    const a = planAgendaSync([], [ev('e9')], win, t, opts([])).put[0];
    const b = planAgendaSync([], [ev('e9')], win, t, opts([])).put[0];
    expect(a.id).toBe(b.id);
  });

  it('agenda de société illisible : ses prestas ne sont pas retirées', () => {
    const r = run([], [], opts([feed([ev('c1', { title: 'Expo' })])]));
    expect(r.base).toHaveLength(1);
    expect(run(r.base, [], opts([], { ownRead: true })).base).toHaveLength(1);
    // lu, et le job a disparu : retiré (pas encore confirmé)
    expect(run(r.base, [], opts([feed([])])).base).toHaveLength(0);
  });

  it('lecture de l’agenda sur une copie en retard : jamais plus récente que la presta remplie ailleurs', () => {
    // nouvelle presta : date de modification très ancienne (la version remplie ailleurs, même id, l'emporte)
    const n = planAgendaSync([], [ev('e1')], win, t, opts([])).put[0];
    expect(n.updatedAt).toBe(AUTO_STAMP);
    // presta existante mise à jour ou masquée par l'agenda : sa date de modification ne change pas
    const old: Prestation = { ...n, updatedAt: '2026-05-05T00:00:00.000Z', agendaStamp: 'vieux' };
    const moved = planAgendaSync([old], [ev('e1', { start: '2026-12-13T08:00', end: '2026-12-13T18:00', stamp: 's2' })], win, t, opts([])).put[0];
    expect(moved.start).toBe('2026-12-13T08:00');
    expect(moved.updatedAt).toBe('2026-05-05T00:00:00.000Z');
    const gone = planAgendaSync([old], [], win, t, opts([])).put[0];
    expect(gone).toMatchObject({ removed: true, agendaGone: true, updatedAt: '2026-05-05T00:00:00.000Z' });
    // l'événement revient : la presta aussi
    const back = planAgendaSync([gone], [ev('e1')], win, t, opts([])).put[0];
    expect(back.removed).toBeUndefined();
  });

  it('synchro : une version « pas encore remplie » reçue ne remplace pas une presta remplie', () => {
    expect(stillDone({ status: 'completee' }, { status: 'a_completer' })).toBe(true);
    expect(stillDone({ status: 'facturee' }, { status: 'planifiee' })).toBe(true);
    expect(stillDone({ status: 'facturee' }, { status: 'completee' })).toBe(false);
    expect(stillDone({ status: 'a_completer' }, { status: 'completee' })).toBe(false);
  });
});
