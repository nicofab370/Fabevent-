import { describe, expect, it } from 'vitest';
import { parseIcs } from '../../src/ics';

/* Lecture d'un agenda iCal (Google Agenda) : repli, échappements, fuseaux, journées entières, récurrences, annulés. */

const cal = (...events: string[][]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
  ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
const ms = (iso: string) => Date.parse(iso);

describe('parseIcs', () => {
  it('lignes repliées et échappements', () => {
    const [e] = parseIcs(cal([
      'UID:a@google.com', 'DTSTART:20261212T070000Z', 'DTEND:20261212T170000Z',
      'SUMMARY:Montage scène\\, son \\; lumière', 'LOCATION:Rue de la Loi 16\\n1000 Bruxe', ' lles',
      'DESCRIPTION:Contact : Jean\\\\Paul', 'LAST-MODIFIED:20261201T100000Z', 'SEQUENCE:2',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:rappel', 'TRIGGER:-PT10M', 'END:VALARM',
    ]));
    expect(e).toEqual({
      uid: 'a@google.com', title: 'Montage scène, son ; lumière', location: 'Rue de la Loi 16\n1000 Bruxelles',
      description: 'Contact : Jean\\Paul', start: '2026-12-12T08:00', end: '2026-12-12T18:00', allDay: false, stamp: '20261201T100000Z#2;tz2',
    });
  });

  it('TZID Europe/Brussels, heure UTC (Z) en été et en hiver, autre fuseau', () => {
    const r = parseIcs(cal(
      ['UID:b1', 'DTSTART;TZID=Europe/Brussels:20261212T080000', 'DTEND;TZID=Europe/Brussels:20261212T180000', 'SUMMARY:B1'],
      ['UID:b2', 'DTSTART:20260701T060000Z', 'DTEND:20260701T150000Z', 'SUMMARY:B2'],
      ['UID:b3', 'DTSTART;TZID="America/New_York":20261212T080000', 'DURATION:PT2H', 'SUMMARY:B3'],
      ['UID:b4', 'DTSTART:20261213T200000', 'DTEND:20261214T020000', 'SUMMARY:flottant'],
    ));
    const by = Object.fromEntries(r.map((e) => [e.uid, [e.start, e.end]]));
    expect(by.b1).toEqual(['2026-12-12T08:00', '2026-12-12T18:00']);
    expect(by.b2).toEqual(['2026-07-01T08:00', '2026-07-01T17:00']);
    expect(by.b3).toEqual(['2026-12-12T14:00', '2026-12-12T16:00']);
    expect(by.b4).toEqual(['2026-12-13T20:00', '2026-12-14T02:00']);
  });

  it('journée entière : fin = dernier jour inclus', () => {
    const r = parseIcs(cal(
      ['UID:c1', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261226', 'SUMMARY:Noël'],
      ['UID:c2', 'DTSTART;VALUE=DATE:20261231', 'SUMMARY:Sans fin'],
    ));
    expect(r.map((e) => [e.uid, e.start, e.end, e.allDay])).toEqual([
      ['c1', '2026-12-24T00:00', '2026-12-25T23:59', true],
      ['c2', '2026-12-31T00:00', '2026-12-31T23:59', true],
    ]);
  });

  it('RRULE hebdomadaire BYDAY + COUNT, EXDATE, occurrence déplacée (RECURRENCE-ID), passage à l’heure d’hiver', () => {
    const r = parseIcs(cal(
      ['UID:r1', 'DTSTART;TZID=Europe/Brussels:20261019T090000', 'DTEND;TZID=Europe/Brussels:20261019T120000',
        'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5', 'EXDATE;TZID=Europe/Brussels:20261021T090000', 'SUMMARY:Cours'],
      ['UID:r1', 'RECURRENCE-ID;TZID=Europe/Brussels:20261026T090000', 'DTSTART;TZID=Europe/Brussels:20261026T140000',
        'DTEND;TZID=Europe/Brussels:20261026T170000', 'SUMMARY:Cours déplacé'],
    ));
    expect(r.map((e) => [e.uid, e.title, e.start, e.end])).toEqual([
      ['r1#2026-10-19', 'Cours', '2026-10-19T09:00', '2026-10-19T12:00'],
      ['r1#2026-10-26', 'Cours déplacé', '2026-10-26T14:00', '2026-10-26T17:00'],
      ['r1#2026-10-28', 'Cours', '2026-10-28T09:00', '2026-10-28T12:00'],
      ['r1#2026-11-02', 'Cours', '2026-11-02T09:00', '2026-11-02T12:00'],
    ]);
  });

  it('RRULE quotidienne INTERVAL + UNTIL, limitée à la fenêtre', () => {
    const r = parseIcs(cal(['UID:d', 'DTSTART;VALUE=DATE:20261201', 'DTEND;VALUE=DATE:20261202', 'RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261209', 'SUMMARY:Un jour sur deux']),
      ms('2026-12-02T00:00:00+01:00'), ms('2026-12-08T00:00:00+01:00'));
    expect(r.map((e) => e.uid)).toEqual(['d#2026-12-03', 'd#2026-12-05', 'd#2026-12-07']);
    const all = parseIcs(cal(['UID:d', 'DTSTART;VALUE=DATE:20261201', 'RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261209', 'SUMMARY:x']));
    expect(all.map((e) => e.start.slice(0, 10))).toEqual(['2026-12-01', '2026-12-03', '2026-12-05', '2026-12-07', '2026-12-09']);
  });

  it('annulés ignorés : événement, série, occurrence ; règle non gérée = premier événement seul', () => {
    const r = parseIcs(cal(
      ['UID:x1', 'STATUS:CANCELLED', 'DTSTART:20261212T080000Z', 'SUMMARY:annulé'],
      ['UID:x2', 'DTSTART:20261214T080000Z', 'DTEND:20261214T090000Z', 'RRULE:FREQ=DAILY;COUNT=3', 'SUMMARY:série'],
      ['UID:x2', 'RECURRENCE-ID:20261215T080000Z', 'STATUS:CANCELLED', 'DTSTART:20261215T080000Z', 'SUMMARY:série'],
      ['UID:x3', 'DTSTART:20261220T080000Z', 'RRULE:FREQ=MONTHLY;BYDAY=1MO', 'SUMMARY:compliqué'],
      ['UID:x4', 'STATUS:CANCELLED', 'DTSTART:20261221T080000Z', 'RRULE:FREQ=DAILY;COUNT=3', 'SUMMARY:série annulée'],
    ));
    expect(r.map((e) => e.uid)).toEqual(['x2#2026-12-14', 'x2#2026-12-16', 'x3']);
  });

  it('fenêtre : un événement qui chevauche le début est gardé', () => {
    const r = parseIcs(cal(
      ['UID:w1', 'DTSTART:20261130T200000Z', 'DTEND:20261201T030000Z', 'SUMMARY:nuit'],
      ['UID:w2', 'DTSTART:20261130T080000Z', 'DTEND:20261130T090000Z', 'SUMMARY:avant'],
    ), ms('2026-12-01T00:00:00+01:00'), ms('2026-12-31T00:00:00+01:00'));
    expect(r.map((e) => e.uid)).toEqual(['w1']);
  });
});
