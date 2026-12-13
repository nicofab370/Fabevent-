import { describe, expect, it } from 'vitest';
import { eventDays, guessClient, isDoubtful, looksPersonal, planAgendaSync } from '../../src/agendaSync';
import type { AgendaEvent } from '../../src/ics';
import type { Contact, Prestation } from '../../src/types';

/* Import de l'agenda dans « Mes prestations » : pas de doublon, une presta ignorée ne revient pas, rien de classé n'est écrasé. */

const t = '2026-01-01T00:00:00.000Z';
const win = { from: '2026-10-01', to: '2027-06-01' };
const ev = (uid: string, extra: Partial<AgendaEvent> = {}): AgendaEvent => ({
  uid, title: 'Montage Fabri', location: 'Liège', description: '', start: '2026-12-12T08:00', end: '2026-12-12T18:00', allDay: false, stamp: 's1#0', ...extra,
});
/** applique un plan à une « base » en mémoire */
function apply(base: Prestation[], events: AgendaEvent[]) {
  const plan = planAgendaSync(base, events, win, t);
  const byId = new Map(base.map((p) => [p.id, p]));
  for (const p of plan.put) byId.set(p.id, p);
  for (const id of plan.remove) byId.delete(id);
  // retirées = masquées (removed), pas effacées : la vue ne montre que les visibles
  return { plan, base: [...byId.values()].filter((p) => !p.removed), all: [...byId.values()] };
}

describe('planAgendaSync', () => {
  it('nouvel événement → presta à trier ; relu deux fois : pas de doublon', () => {
    const a = apply([], [ev('e1')]);
    expect(a.plan).toMatchObject({ added: 1, updated: 0, removed: 0 });
    expect(a.base[0]).toMatchObject({ source: 'agenda', agendaUid: 'e1', status: 'a_trier', title: 'Montage Fabri', location: 'Liège', start: '2026-12-12T08:00', end: '2026-12-12T18:00', agendaStamp: 's1#0' });
    expect(a.base[0].days.map((d) => [d.date, d.start, d.end])).toEqual([['2026-12-12', '08:00', '18:00']]);
    const b = apply(a.base, [ev('e1')]);
    expect(b.plan).toMatchObject({ added: 0, updated: 0, removed: 0, put: [] });
    expect(b.base).toHaveLength(1);
  });

  it('événement modifié : mis à jour si à trier ou planifiée, jamais si complétée / facturée', () => {
    const a = apply([], [ev('e1'), ev('e2'), ev('e3')]);
    const set = (uid: string, status: Prestation['status']) => { const p = a.base.find((x) => x.agendaUid === uid)!; p.status = status; p.contactId = 'c1'; };
    set('e2', 'planifiee'); set('e3', 'completee');
    const moved = { start: '2026-12-13T09:00', end: '2026-12-13T17:00', stamp: 's2#1' };
    const b = apply(a.base, [ev('e1', moved), ev('e2', moved), ev('e3', moved)]);
    expect(b.plan.updated).toBe(2);
    const get = (uid: string) => b.base.find((x) => x.agendaUid === uid)!;
    expect([get('e1').start, get('e2').start, get('e3').start]).toEqual(['2026-12-13T09:00', '2026-12-13T09:00', '2026-12-12T08:00']);
    expect(get('e2')).toMatchObject({ status: 'planifiee', contactId: 'c1' });
    expect(get('e2').days.map((d) => [d.date, d.start, d.end])).toEqual([['2026-12-13', '09:00', '17:00']]);
    // même stamp : rien
    expect(apply(b.base, [ev('e1', moved)]).plan.put).toEqual([]);
  });

  it('une presta ignorée ne réapparaît jamais, même modifiée ou relue', () => {
    const a = apply([], [ev('e1')]);
    a.base[0].status = 'ignoree';
    const b = apply(a.base, [ev('e1', { title: 'Autre', stamp: 's9#3' })]);
    expect(b.plan).toMatchObject({ added: 0, updated: 0, removed: 0, put: [] });
    expect(b.base).toEqual([expect.objectContaining({ status: 'ignoree', title: 'Montage Fabri' })]);
  });

  it('événement disparu : supprimé seulement si à trier et dans la fenêtre lue', () => {
    const a = apply([], [ev('e1'), ev('e2'), ev('e3', { start: '2026-01-05T08:00', end: '2026-01-05T18:00' })]);
    a.base.find((x) => x.agendaUid === 'e2')!.status = 'planifiee';
    const b = apply(a.base, []);
    expect(b.plan.removed).toBe(1);
    expect(b.base.map((p) => p.agendaUid).sort()).toEqual(['e2', 'e3']);
  });
});

describe('journées d’un événement', () => {
  it('une par jour, nuit sur le lendemain, journée entière sans heures', () => {
    expect(eventDays({ start: '2026-12-12T08:00', end: '2026-12-14T18:00', allDay: false }).map((d) => [d.date, d.start, d.end]))
      .toEqual([['2026-12-12', '08:00', '18:00'], ['2026-12-13', '08:00', '18:00'], ['2026-12-14', '08:00', '18:00']]);
    expect(eventDays({ start: '2026-12-12T20:00', end: '2026-12-13T02:00', allDay: false }).map((d) => [d.date, d.start, d.end]))
      .toEqual([['2026-12-12', '20:00', '02:00']]);
    expect(eventDays({ start: '2026-12-24T00:00', end: '2026-12-25T23:59', allDay: true }).map((d) => [d.date, d.start, d.end]))
      .toEqual([['2026-12-24', undefined, undefined], ['2026-12-25', undefined, undefined]]);
  });
});

describe('guessClient', () => {
  const c = (id: string, company: string, type: Contact['type'] = 'client'): Contact => ({ id, createdAt: t, updatedAt: t, type, company });
  const contacts = [c('1', 'Fabri SRL'), c('2', 'Événements Léon'), c('3', 'Liège Expo', 'lieu'), c('4', 'Léon'), c('5', 'AB')];
  it('nom de société dans le titre ou le lieu, sans casse ni accents, mots entiers', () => {
    expect(guessClient('Montage FABRI – scène', contacts)?.id).toBe('1');
    expect(guessClient('Régie evenements leon', contacts)?.id).toBe('2');
    expect(guessClient('Régie', contacts, 'Chez Léon, Namur')?.id).toBe('4');
    expect(guessClient('Liège Expo montage', contacts)).toBeUndefined();
    expect(guessClient('Fabrication', contacts)).toBeUndefined();
    expect(guessClient('AB montage', contacts)).toBeUndefined();
  });
});

describe('mode « tout est un job »', () => {
  const at = new Date('2026-12-10T12:00');
  const arto: Contact = { id: 'arto', createdAt: t, updatedAt: t, type: 'client', company: 'Arto', prestaRules: { agendaKeywords: 'Forest National, Lotto Arena' } };
  const sono: Contact = { id: 'sono', createdAt: t, updatedAt: t, type: 'client', company: 'Sono Plus SRL' };
  const contacts = [arto, sono];
  const run = (base: Prestation[], events: AgendaEvent[], history: Prestation[] = base) => {
    const plan = planAgendaSync(base, events, win, t, { mode: 'jobs', contacts, history, at });
    const byId = new Map(base.map((p) => [p.id, p]));
    for (const p of plan.put) byId.set(p.id, p);
    for (const id of plan.remove) byId.delete(id);
    // retirées = masquées (removed), pas effacées : la vue ne montre que les visibles
  return { plan, base: [...byId.values()].filter((p) => !p.removed), all: [...byId.values()] };
  };

  it('chaque événement devient un job relié au client deviné, planifié ou à compléter s\'il est fini', () => {
    const r = run([], [
      ev('e1', { title: 'Concert', location: 'Forest National, Bruxelles', start: '2026-12-12T08:00', end: '2026-12-12T23:00' }),
      ev('e2', { title: 'Sono Plus – salon', start: '2026-12-05T08:00', end: '2026-12-05T18:00' }),
      ev('e3', { title: 'Dentiste', location: '', start: '2026-12-15T10:00', end: '2026-12-15T11:00' }),
    ]);
    const get = (uid: string) => r.base.find((p) => p.agendaUid === uid)!;
    expect(get('e1')).toMatchObject({ contactId: 'arto', status: 'planifiee', agendaAuto: true });
    expect(get('e2')).toMatchObject({ contactId: 'sono', status: 'a_completer', agendaAuto: true });
    expect(get('e3')).toMatchObject({ contactId: undefined, status: 'planifiee' });
    // proposés à la suppression : sans client ou perso
    expect(r.base.filter(isDoubtful).map((p) => p.agendaUid)).toEqual(['e3']);
    expect(looksPersonal('Anniv de maman')).toBe(true);
    expect(looksPersonal('Montage Forest National')).toBe(false);
  });

  it('un job automatique qui disparaît de l\'agenda est retiré ; confirmé par moi, il reste', () => {
    const a = run([], [ev('e1', { title: 'Arto' }), ev('e2', { title: 'Arto' })]);
    const kept = a.base.map((p) => (p.agendaUid === 'e2' ? { ...p, agendaAuto: undefined } : p));
    const b = run(kept, []);
    expect(b.base.map((p) => p.agendaUid)).toEqual(['e2']);
  });

  it('les événements encore « à trier » deviennent des jobs ; un client reconnu plus tard est relié', () => {
    const old = planAgendaSync([], [ev('e1', { title: 'Lotto Arena' }), ev('e2', { title: 'Inconnu SA' })], win, t).put;
    expect(old.every((p) => p.status === 'a_trier')).toBe(true);
    const r = run(old, [ev('e1', { title: 'Lotto Arena' }), ev('e2', { title: 'Inconnu SA' })]);
    expect(r.base.find((p) => p.agendaUid === 'e1')).toMatchObject({ contactId: 'arto', agendaAuto: true });
    const e2 = r.base.find((p) => p.agendaUid === 'e2')!;
    expect(e2.contactId).toBeUndefined();
    const inconnu: Contact = { id: 'inc', createdAt: t, updatedAt: t, type: 'client', company: 'Inconnu' };
    const plan = planAgendaSync(r.base, [ev('e2', { title: 'Inconnu SA' })], win, t, { mode: 'jobs', contacts: [...contacts, inconnu], at });
    expect(plan.put.find((p) => p.agendaUid === 'e2')?.contactId).toBe('inc');
  });

  it('apprentissage : même lieu ou même titre qu\'un job déjà relié à un client', () => {
    const past = { id: 'h1', createdAt: t, updatedAt: t, title: 'Montage scène', location: 'Palais 12, Heysel', contactId: 'sono', status: 'facturee', start: '2026-11-01T08:00', end: '2026-11-01T18:00', days: [], source: 'manuel' } as Prestation;
    expect(guessClient('Démontage', contacts, 'Palais 12, Heysel', [past])?.id).toBe('sono');
    expect(guessClient('Montage scène', contacts, '', [past])?.id).toBe('sono');
    // le nom ou un mot-clé dans le titre passe avant l'historique
    expect(guessClient('Arto démontage', contacts, 'Palais 12, Heysel', [past])?.id).toBe('arto');
    // un job ignoré n'apprend rien
    expect(guessClient('Montage scène', contacts, '', [{ ...past, status: 'ignoree' }])).toBeUndefined();
  });
});
