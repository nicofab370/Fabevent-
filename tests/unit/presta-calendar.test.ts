import { describe, expect, it } from 'vitest';
import { calKind, monthGrid, prestaDates } from '../../src/components/PrestaCalendar';
import type { Prestation } from '../../src/types';

const p = (x: Partial<Prestation>) => ({ id: 'a', title: 'T', start: '2026-12-04T08:00', end: '2026-12-04T18:00', days: [], status: 'planifiee', source: 'manuel', ...x } as Prestation);

describe('calendrier des prestas', () => {
  it('grille du lundi au dimanche', () => {
    const g = monthGrid('2026-12');
    expect(g[0]).toBe('2026-11-30');
    expect(g.length % 7).toBe(0);
    expect(g).toContain('2026-12-31');
  });
  it('jours d’une presta : journées saisies, sinon la période', () => {
    expect(prestaDates(p({ end: '2026-12-06T02:00' }))).toEqual(['2026-12-04', '2026-12-05', '2026-12-06']);
    expect(prestaDates(p({ days: [{ date: '2026-12-10' }, { date: '2026-12-08' }] as Prestation['days'] }))).toEqual(['2026-12-08', '2026-12-10']);
  });
  it('validée / à compléter / prévue', () => {
    expect(calKind(p({ status: 'completee' }))).toBe('ok');
    expect(calKind(p({ status: 'facturee' }))).toBe('ok');
    expect(calKind(p({ status: 'a_completer' }))).toBe('todo');
    expect(calKind(p({ status: 'planifiee' }))).toBe('plan');
    expect(calKind(p({ status: 'ignoree' }))).toBeNull();
  });
});
