import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseIcs } from '../../src/ics';

/*
 * Lecture de l'agenda côté serveur (server/_agenda.php) : fe_ics_parse donne exactement le même résultat que
 * parseIcs (src/ics.ts) ; fe_agenda_fetch refuse tout ce qui n'est pas une adresse iCal https d'un fournisseur connu.
 */
const hasPhp = spawnSync('php', ['-v']).status === 0;
const lib = resolve(__dirname, '../../server/_agenda.php');
const dir = mkdtempSync(join(tmpdir(), 'fe-agenda-'));

function php(code: string): string {
  const f = join(dir, `t${Math.random().toString(36).slice(2)}.php`);
  writeFileSync(f, `<?php\nrequire ${JSON.stringify(lib)};\n${code}`);
  const r = spawnSync('php', [f], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout;
}

const ICS = [
  'BEGIN:VCALENDAR', 'VERSION:2.0',
  'BEGIN:VEVENT', 'UID:a@google.com', 'DTSTART:20261212T070000Z', 'DTEND:20261212T170000Z', 'SUMMARY:Montage scène\\, son',
  'LOCATION:Rue de la Loi 16\\n1000 Bruxe', ' lles', 'LAST-MODIFIED:20261201T100000Z', 'SEQUENCE:2',
  'BEGIN:VALARM', 'TRIGGER:-PT10M', 'DESCRIPTION:rappel', 'END:VALARM', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:b', 'DTSTART;TZID="America/New_York":20260701T080000', 'DURATION:PT2H30M', 'SUMMARY:NY', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:c', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261226', 'SUMMARY:Noël', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:r1', 'DTSTART;TZID=Europe/Brussels:20261019T090000', 'DTEND;TZID=Europe/Brussels:20261019T120000',
  'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5', 'EXDATE;TZID=Europe/Brussels:20261021T090000', 'SUMMARY:Cours', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:r1', 'RECURRENCE-ID;TZID=Europe/Brussels:20261026T090000', 'DTSTART;TZID=Europe/Brussels:20261026T140000',
  'DTEND;TZID=Europe/Brussels:20261026T170000', 'SUMMARY:Cours déplacé', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:d', 'DTSTART;VALUE=DATE:20261201', 'RRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261209', 'SUMMARY:Un jour sur deux', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:w', 'DTSTART;TZID=Europe/Brussels:20261102T080000', 'DTEND;TZID=Europe/Brussels:20261102T100000', 'RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261231T225959Z', 'SUMMARY:quinzaine', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:m', 'DTSTART:20260131T080000Z', 'RRULE:FREQ=MONTHLY;COUNT=4', 'SUMMARY:mensuel', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:x', 'STATUS:CANCELLED', 'DTSTART:20261212T080000Z', 'SUMMARY:annulé', 'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe.skipIf(!hasPhp)('agenda côté serveur (PHP)', () => {
  it('fe_ics_parse = parseIcs (sans fenêtre et avec fenêtre)', () => {
    const f = join(dir, 'agenda.ics');
    writeFileSync(f, ICS);
    const from = Date.parse('2026-10-25T00:00:00+02:00'), to = Date.parse('2026-12-06T00:00:00+01:00');
    const out = JSON.parse(php(`$ics = file_get_contents(${JSON.stringify(f)});
echo json_encode([fe_ics_parse($ics), fe_ics_parse($ics, ${from / 1000}, ${to / 1000})], JSON_UNESCAPED_UNICODE);`));
    expect(out[0]).toEqual(parseIcs(ICS));
    expect(out[1]).toEqual(parseIcs(ICS, from, to));
    expect(out[0].length).toBeGreaterThan(10);
  });

  it('fe_agenda_fetch : https et fournisseurs connus seulement', () => {
    const out = php(`foreach (['http://calendar.google.com/calendar/ical/x/basic.ics', 'https://evil.example/x.ics', 'https://calendar.google.com:8443/x.ics',
      'https://user:pw@calendar.google.com/x.ics', 'file:///etc/passwd', 'https://calendar.google.com.evil.example/x.ics'] as $u) {
  try { fe_agenda_fetch($u); echo "OK\\n"; } catch (RuntimeException $e) { echo "REFUS\\n"; }
}
echo fe_agenda_url('webcal://p42-caldav.icloud.com/published/2/abc') ?? 'null', "\\n";
echo fe_agenda_url('https://outlook.office365.com/owa/calendar/x/reachcalendar.ics') ?? 'null', "\\n";
// agenda d'une société (outil de planning) : tout hôte https, jamais http, identifiants ni autre port
echo fe_agenda_url('https://planning.example.com/feed.ics') ?? 'null', "\\n";
echo fe_agenda_url('webcal://planning.example.com/feed.ics', true) ?? 'null', "\\n";
echo fe_agenda_url('http://planning.example.com/feed.ics', true) ?? 'null', "\\n";
echo fe_agenda_url('https://planning.example.com:8443/feed.ics', true) ?? 'null', "\\n";`);
    expect(out.trim().split('\n')).toEqual(['REFUS', 'REFUS', 'REFUS', 'REFUS', 'REFUS', 'REFUS',
      'https://p42-caldav.icloud.com/published/2/abc', 'https://outlook.office365.com/owa/calendar/x/reachcalendar.ics',
      'null', 'https://planning.example.com/feed.ics', 'null', 'null']);
  });
});

/** Fuseaux à la Outlook : nom inconnu décrit par VTIMEZONE, « (UTC+01:00) … », tzone://Microsoft/Utc, X-WR-TIMEZONE */
const OUTLOOK = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-TIMEZONE:UTC',
  'BEGIN:VTIMEZONE', 'TZID:Customized Time Zone', 'BEGIN:STANDARD', 'DTSTART:16010101T000000', 'TZOFFSETFROM:+0000', 'TZOFFSETTO:+0000', 'END:STANDARD', 'END:VTIMEZONE',
  'BEGIN:VTIMEZONE', 'TZID:Customized Time Zone 1', 'BEGIN:STANDARD', 'DTSTART:16011028T030000', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'END:STANDARD',
  'BEGIN:DAYLIGHT', 'DTSTART:16010325T020000', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'END:DAYLIGHT', 'END:VTIMEZONE',
  'BEGIN:VEVENT', 'UID:o1', 'DTSTART;TZID=Customized Time Zone:20261212T070000', 'DTEND;TZID=Customized Time Zone:20261212T160000', 'SUMMARY:UTC perso', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:o2', 'DTSTART;TZID=Customized Time Zone 1:20260710T080000', 'DTEND;TZID=Customized Time Zone 1:20260710T170000', 'SUMMARY:Bruxelles perso', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:o3', 'DTSTART;TZID="(UTC+01:00) Bruxelles, Copenhague, Madrid, Paris":20260710T080000', 'DTEND;TZID="(UTC+01:00) Bruxelles, Copenhague, Madrid, Paris":20260710T170000', 'SUMMARY:nom long', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:o4', 'DTSTART;TZID=tzone://Microsoft/Utc:20260710T060000', 'DTEND;TZID=tzone://Microsoft/Utc:20260710T150000', 'SUMMARY:tzone', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:o5', 'DTSTART:20260710T060000', 'DTEND:20260710T150000', 'SUMMARY:flottant (X-WR-TIMEZONE UTC)', 'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

describe('fuseaux Outlook', () => {
  const at = (uid: string, evs: { uid: string; start: string; end: string }[]) => { const e = evs.find((x) => x.uid === uid)!; return `${e.start} ${e.end}`; };
  it('navigateur : heures de Bruxelles justes', () => {
    const evs = parseIcs(OUTLOOK);
    expect(at('o1', evs)).toBe('2026-12-12T08:00 2026-12-12T17:00');
    expect(at('o2', evs)).toBe('2026-07-10T08:00 2026-07-10T17:00');
    expect(at('o3', evs)).toBe('2026-07-10T08:00 2026-07-10T17:00');
    expect(at('o4', evs)).toBe('2026-07-10T08:00 2026-07-10T17:00');
    expect(at('o5', evs)).toBe('2026-07-10T08:00 2026-07-10T17:00');
  });
  it.skipIf(!hasPhp)('serveur : même résultat', () => {
    const f = join(dir, 'outlook.ics');
    writeFileSync(f, OUTLOOK);
    expect(JSON.parse(php(`echo json_encode(fe_ics_parse(file_get_contents(${JSON.stringify(f)})), JSON_UNESCAPED_UNICODE);`))).toEqual(parseIcs(OUTLOOK));
  });
});
