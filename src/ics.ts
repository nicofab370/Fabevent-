/*
 * Lecture d'un agenda iCalendar (.ics : Google Agenda, Outlook, iCloud) → liste d'événements à plat.
 * Même parseur que server/_agenda.php (fe_ics_parse) : les deux doivent donner le même résultat (tests).
 *
 * Pris en charge : lignes repliées, échappements (\n \, \; \\), TZID (fuseaux IANA et quelques noms Windows
 * d'Outlook), heures UTC (« Z »), heures flottantes (= heure de Bruxelles), journées entières (VALUE=DATE),
 * DTEND ou DURATION, STATUS:CANCELLED (ignoré), récurrences simples (RRULE FREQ=DAILY/WEEKLY avec INTERVAL,
 * COUNT, UNTIL, BYDAY ; MONTHLY/YEARLY sans BYxxx : même jour du mois / de l'année), EXDATE, RECURRENCE-ID
 * (occurrence modifiée ou annulée).
 *
 * Sortie : heures locales Europe/Brussels « AAAA-MM-JJTHH:MM ». Journée entière : start = « …T00:00 » du premier
 * jour, end = « …T23:59 » du DERNIER jour (inclus). Une occurrence d'une récurrence a l'uid « uid#AAAA-MM-JJ »
 * (date locale de Bruxelles du début de l'occurrence prévue). Règle non gérée (BYSETPOS, BYMONTHDAY, FREQ horaire…) :
 * seul le premier événement est gardé.
 */

export interface AgendaEvent {
  uid: string;
  title: string;
  location: string;
  description: string;
  /** début et fin, heure locale de Bruxelles (AAAA-MM-JJTHH:MM) ; journée entière : fin = dernier jour T23:59 */
  start: string;
  end: string;
  allDay: boolean;
  /** version de l'événement : LAST-MODIFIED (sinon DTSTAMP) + « #SEQUENCE » */
  stamp: string;
}

export const AGENDA_TZ = 'Europe/Brussels';

/** Noms de fuseaux Windows (Outlook / Exchange) les plus courants → IANA */
const WINDOWS_TZ: Record<string, string> = {
  'romance standard time': 'Europe/Paris', 'w. europe standard time': 'Europe/Berlin', 'central europe standard time': 'Europe/Budapest',
  'central european standard time': 'Europe/Warsaw', 'gmt standard time': 'Europe/London', 'utc': 'UTC', 'coordinated universal time': 'UTC',
  'e. europe standard time': 'Europe/Bucharest', 'fle standard time': 'Europe/Helsinki',
};

interface Prop { name: string; params: Record<string, string>; value: string }

/** « DTSTART;TZID="Europe/Brussels":20261212T080000 » → propriété (paramètres entre guillemets compris). */
function parseLine(line: string): Prop | null {
  let i = 0, inQ = false;
  let colon = -1;
  for (; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQ = !inQ;
    // « TZID=tzone://Microsoft/Utc » sans guillemets (Outlook) : ce « : » fait partie du paramètre
    else if (c === ':' && !inQ && line.slice(i + 1, i + 3) !== '//') { colon = i; break; }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon), value = line.slice(colon + 1);
  const parts: string[] = [];
  let cur = ''; inQ = false;
  for (const c of head) {
    if (c === '"') { inQ = !inQ; continue; }
    if (c === ';' && !inQ) { parts.push(cur); cur = ''; } else cur += c;
  }
  parts.push(cur);
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const k = p.indexOf('=');
    if (k > 0) params[p.slice(0, k).toUpperCase()] = p.slice(k + 1);
  }
  return { name: parts[0].toUpperCase(), params, value };
}

/** Texte iCalendar → texte (\n, \, \; \\). */
export function icsUnescape(v: string): string {
  return v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

/* ---------- dates et fuseaux ---------- */

/** heure murale (dans un fuseau) */
interface Wall { y: number; mo: number; d: number; h: number; mi: number }
/** valeur de date ICS : journée entière, ou heure murale dans un fuseau (IANA, 'UTC') */
interface IcsTime { date: boolean; wall: Wall; zone: string }

const pad = (n: number) => String(n).padStart(2, '0');
const dtf = new Map<string, Intl.DateTimeFormat>();
function zoneOk(zone: string): boolean {
  try { formatter(zone); return true; } catch { return false; }
}
function formatter(zone: string): Intl.DateTimeFormat {
  let f = dtf.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    dtf.set(zone, f);
  }
  return f;
}
/** instant → heure murale dans un fuseau */
function wallOf(ms: number, zone: string): Wall {
  if (zone === 'UTC') { const d = new Date(ms); return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }; }
  const p: Record<string, number> = {};
  for (const x of formatter(zone).formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour % 24, mi: p.minute };
}
const wallUtc = (w: Wall) => Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi);
/** heure murale dans un fuseau → instant (heure qui n'existe pas au passage à l'heure d'été : décalée d'une heure) */
function toMs(w: Wall, zone: string): number {
  const guess = wallUtc(w);
  if (zone === 'UTC') return guess;
  let t = guess - (wallUtc(wallOf(guess, zone)) - guess);
  t = guess - (wallUtc(wallOf(t, zone)) - t);
  return t;
}
const fmtWall = (w: Wall) => `${w.y}-${pad(w.mo)}-${pad(w.d)}T${pad(w.h)}:${pad(w.mi)}`;
const ymdOf = (w: Wall) => `${w.y}-${pad(w.mo)}-${pad(w.d)}`;
/** date + n jours (calendrier) */
function addDays(w: Wall, n: number): Wall {
  const d = new Date(Date.UTC(w.y, w.mo - 1, w.d + n));
  return { ...w, y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate() };
}
/** jour de la semaine, 0 = lundi */
const weekday = (w: Wall) => (new Date(Date.UTC(w.y, w.mo - 1, w.d)).getUTCDay() + 6) % 7;

/** fuseaux décrits dans le fichier (VTIMEZONE) et fuseau par défaut (X-WR-TIMEZONE), le temps d'un parseIcs */
let fileZones = new Map<string, string>();
let fileDefault = AGENDA_TZ;

/** décalage « +0100 » / « -0430 » → minutes */
const offsetMin = (v: string | undefined): number | undefined => {
  const m = /^([+-])(\d{2})(\d{2})/.exec((v || '').trim());
  return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : undefined;
};

/**
 * Fuseau IANA équivalent à un VTIMEZONE d'après ses décalages (heure d'hiver / d'été) : Outlook nomme parfois ses
 * fuseaux « Customized Time Zone » ou « (UTC+01:00) Bruxelles, … », que le navigateur ne connaît pas.
 */
export function zoneFromOffsets(std: number | undefined, dst: number | undefined): string | undefined {
  if (std == null) return undefined;
  const known: Record<string, string> = { '60/120': 'Europe/Brussels', '0/60': 'Europe/London', '0/': 'UTC', '0/0': 'UTC', '120/180': 'Europe/Helsinki', '-300/-240': 'America/New_York', '-480/-420': 'America/Los_Angeles' };
  const k = `${std}/${dst ?? ''}`;
  if (known[k]) return known[k];
  // sans heure d'été et heure ronde : Etc/GMT (signe inversé)
  if ((dst == null || dst === std) && std % 60 === 0) return std === 0 ? 'UTC' : `Etc/GMT${std > 0 ? '-' : '+'}${Math.abs(std / 60)}`;
  return undefined;
}

/** VTIMEZONE du fichier : TZID → fuseau IANA */
function readZones(lines: string[]): Map<string, string> {
  const out = new Map<string, string>();
  let tzid: string | undefined, part: 'STANDARD' | 'DAYLIGHT' | undefined, std: number | undefined, dst: number | undefined, inTz = false;
  for (const l of lines) {
    if (l === 'BEGIN:VTIMEZONE') { inTz = true; tzid = undefined; std = dst = undefined; continue; }
    if (!inTz) continue;
    if (l === 'END:VTIMEZONE') { inTz = false; const z = zoneFromOffsets(std, dst); if (tzid && z) out.set(tzid.toLowerCase(), z); continue; }
    if (l === 'BEGIN:STANDARD' || l === 'BEGIN:DAYLIGHT') { part = l.slice(6) as 'STANDARD' | 'DAYLIGHT'; continue; }
    if (l.startsWith('END:')) { part = undefined; continue; }
    const m = /^([A-Z-]+)(?:;[^:]*)?:(.*)$/.exec(l);
    if (!m) continue;
    if (m[1] === 'TZID' && !part) tzid = m[2].replace(/^"|"$/g, '').replace(/^\/+/, '').trim();
    if (m[1] === 'TZOFFSETTO') { const o = offsetMin(m[2]); if (part === 'DAYLIGHT') dst = o; else if (part === 'STANDARD' && std == null) std = o; }
  }
  return out;
}

function resolveZone(tzid: string | undefined): string {
  if (!tzid) return fileDefault;
  const z = tzid.replace(/^"|"$/g, '').replace(/^\/+/, '').trim();
  const win = WINDOWS_TZ[z.toLowerCase()];
  if (win) return win;
  if (/^(utc|gmt|z)$/i.test(z) || /^tzone:\/\/microsoft\/utc$/i.test(z)) return 'UTC';
  if (!/[\s(]/.test(z) && zoneOk(z)) return z;
  const fromFile = fileZones.get(z.toLowerCase());
  if (fromFile) return fromFile;
  // « (UTC+01:00) Bruxelles, Copenhague, Madrid, Paris » : décalage du nom
  const m = /\(UTC([+-])(\d{2}):(\d{2})\)/i.exec(z);
  if (m) return zoneFromOffsets((m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]), /brux|brus|paris|amsterdam|berlin|madrid|rome|copenh|stockholm|vienn|prague|warsaw|varsovie/i.test(z) ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) + 60 : undefined) || fileDefault;
  if (/^\(UTC\)/i.test(z)) return /dublin|lisbon|lisbonne|london|londres|edinburgh/i.test(z) ? 'Europe/London' : 'UTC';
  return fileDefault;
}

/** « 20261212 », « 20261212T080000 », « 20261212T070000Z » (+ TZID / VALUE=DATE) → IcsTime, ou null */
function parseTime(value: string, params: Record<string, string>): IcsTime | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const wall: Wall = { y: +m[1], mo: +m[2], d: +m[3], h: m[4] ? +m[4] : 0, mi: m[5] ? +m[5] : 0 };
  if (!m[4] || params.VALUE === 'DATE') return { date: true, wall: { ...wall, h: 0, mi: 0 }, zone: AGENDA_TZ };
  return { date: false, wall, zone: m[7] ? 'UTC' : resolveZone(params.TZID) };
}
const msOf = (t: IcsTime) => toMs(t.wall, t.zone);
/** date locale de Bruxelles d'une valeur (clé des occurrences, EXDATE, RECURRENCE-ID) */
const keyOf = (t: IcsTime) => (t.date ? ymdOf(t.wall) : ymdOf(wallOf(msOf(t), AGENDA_TZ)));

/** « PT1H30M », « P1D », « P2W » → millisecondes (null si illisible) */
function parseDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const ms = ((+(m[2] || 0) * 7 + +(m[3] || 0)) * 86400 + +(m[4] || 0) * 3600 + +(m[5] || 0) * 60 + +(m[6] || 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}

/* ---------- événements ---------- */

interface RawEvent {
  uid: string; title: string; location: string; description: string; status: string;
  start?: IcsTime; end?: IcsTime; duration?: number | null;
  rrule?: string; exdates: IcsTime[]; recurrenceId?: IcsTime; stamp: string;
}

/** lignes du fichier, lignes repliées recollées */
const unfoldLines = (ics: string) => ics.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');

function rawEvents(ics: string): RawEvent[] {
  const lines = unfoldLines(ics);
  const out: RawEvent[] = [];
  let ev: (RawEvent & { lm?: string; ds?: string; seq?: string }) | null = null;
  let sub = 0; // composants imbriqués (VALARM)
  for (const line of lines) {
    if (!line) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      if (p.value.toUpperCase() === 'VEVENT' && !ev) ev = { uid: '', title: '', location: '', description: '', status: '', exdates: [], stamp: '' };
      else if (ev) sub++;
      continue;
    }
    if (p.name === 'END') {
      if (!ev) continue;
      if (sub > 0) { sub--; continue; }
      if (p.value.toUpperCase() === 'VEVENT') {
        // « ;tz2 » : lecture des fuseaux corrigée — les jobs déjà importés sont relus une fois avec la bonne heure
        ev.stamp = `${ev.lm || ev.ds || ''}#${ev.seq || '0'};tz2`;
        delete ev.lm; delete ev.ds; delete ev.seq;
        out.push(ev);
        ev = null;
      }
      continue;
    }
    if (!ev || sub > 0) continue;
    switch (p.name) {
      case 'UID': ev.uid = p.value.trim(); break;
      case 'SUMMARY': ev.title = icsUnescape(p.value).trim(); break;
      case 'LOCATION': ev.location = icsUnescape(p.value).trim(); break;
      case 'DESCRIPTION': ev.description = icsUnescape(p.value).trim(); break;
      case 'STATUS': ev.status = p.value.trim().toUpperCase(); break;
      case 'DTSTART': ev.start = parseTime(p.value, p.params) ?? undefined; break;
      case 'DTEND': ev.end = parseTime(p.value, p.params) ?? undefined; break;
      case 'DURATION': ev.duration = parseDuration(p.value); break;
      case 'RRULE': ev.rrule = p.value.trim(); break;
      case 'EXDATE':
        for (const v of p.value.split(',')) { const t = parseTime(v, p.params); if (t) ev.exdates.push(t); }
        break;
      case 'RECURRENCE-ID': ev.recurrenceId = parseTime(p.value, p.params) ?? undefined; break;
      case 'LAST-MODIFIED': ev.lm = p.value.trim(); break;
      case 'DTSTAMP': ev.ds = p.value.trim(); break;
      case 'SEQUENCE': ev.seq = p.value.trim(); break;
    }
  }
  return out;
}

/** Occurrence calculée : début (heure murale du fuseau de l'événement) */
interface Occ { start: IcsTime; key: string }

const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const MAX_OCC = 3000;

/**
 * Occurrences d'une récurrence jusqu'à `toMs` (début avant la fin de fenêtre). null = règle non gérée.
 */
function expand(ev: RawEvent, toMsLimit: number): Occ[] | null {
  const start = ev.start!;
  const r: Record<string, string> = {};
  for (const part of ev.rrule!.split(';')) { const k = part.indexOf('='); if (k > 0) r[part.slice(0, k).toUpperCase()] = part.slice(k + 1).toUpperCase(); }
  const freq = r.FREQ;
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  if (['BYSETPOS', 'BYMONTHDAY', 'BYYEARDAY', 'BYWEEKNO', 'BYHOUR', 'BYMINUTE', 'BYSECOND', 'BYMONTH'].some((k) => r[k])) return null;
  if (r.BYDAY && (freq === 'MONTHLY' || freq === 'YEARLY')) return null;
  const interval = Math.max(1, parseInt(r.INTERVAL || '1', 10) || 1);
  const count = r.COUNT ? Math.max(0, parseInt(r.COUNT, 10) || 0) : Infinity;
  let byDay: number[] | null = null;
  if (r.BYDAY) {
    byDay = [];
    for (const d of r.BYDAY.split(',')) { const i = DAYS.indexOf(d.replace(/^[+-]?\d+/, '')); if (i < 0) return null; byDay.push(i); }
    byDay.sort((a, b) => a - b);
  }
  // UNTIL : date (inclus jusqu'à ce jour) ou instant
  let untilMs = Infinity;
  if (r.UNTIL) {
    const u = parseTime(r.UNTIL, {});
    if (u) untilMs = u.date ? toMs({ ...u.wall, h: 23, mi: 59 }, start.date ? AGENDA_TZ : start.zone)
      : toMs(u.wall, /Z$/.test(r.UNTIL) ? 'UTC' : start.zone);
  }
  const out: Occ[] = [];
  let n = 0;
  const push = (w: Wall): boolean => {
    const t: IcsTime = { ...start, wall: w };
    const ms = start.date ? toMs(w, AGENDA_TZ) : toMs(w, start.zone);
    if (ms > untilMs || ms > toMsLimit || n >= count || n >= MAX_OCC) return false;
    n++;
    out.push({ start: t, key: keyOf(t) });
    return true;
  };
  const w0 = start.wall;
  if (freq === 'DAILY') {
    for (let k = 0; k < MAX_OCC * 7; k++) {
      const w = addDays(w0, k * interval);
      if (byDay && !byDay.includes(weekday(w))) continue;
      if (!push(w)) break;
    }
  } else if (freq === 'WEEKLY') {
    const days = byDay ?? [weekday(w0)];
    const monday = addDays(w0, -weekday(w0));
    outer: for (let k = 0; k < MAX_OCC; k++) {
      for (const d of days) {
        const w = addDays(monday, k * 7 * interval + d);
        if (wallUtc(w) < wallUtc(w0)) continue;
        if (!push(w)) break outer;
      }
    }
  } else {
    for (let k = 0; k < MAX_OCC; k++) {
      const months = freq === 'MONTHLY' ? k * interval : k * interval * 12;
      const y = w0.y + Math.floor((w0.mo - 1 + months) / 12), mo = ((w0.mo - 1 + months) % 12) + 1;
      const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      if (w0.d > dim) continue; // 31 d'un mois plus court, 29 février : pas d'occurrence (RFC 5545)
      if (!push({ ...w0, y, mo })) break;
    }
  }
  return out;
}

/** Événement (ou occurrence commençant à `start`, même durée) → champs de sortie, ou null hors fenêtre */
function finish(ev: RawEvent, start: IcsTime, uid: string, from: number, to: number): AgendaEvent | null {
  const s = ev.start!;
  let endMs: number;
  if (start.date) {
    // journée entière : DTEND exclusif ; sinon DURATION ; sinon 1 jour
    let days = 1;
    if (ev.end) days = Math.round((wallUtc({ ...ev.end.wall, h: 0, mi: 0 }) - wallUtc(s.wall)) / 86400000);
    else if (ev.duration != null) days = Math.round(ev.duration / 86400000);
    days = Math.max(1, days);
    const last = addDays(start.wall, days - 1);
    const a = toMs(start.wall, AGENDA_TZ);
    endMs = toMs(addDays(start.wall, days), AGENDA_TZ);
    if (endMs <= from || a >= to) return null;
    return { uid, title: ev.title, location: ev.location, description: ev.description, start: `${ymdOf(start.wall)}T00:00`, end: `${ymdOf(last)}T23:59`, allDay: true, stamp: ev.stamp };
  }
  const a = msOf(start);
  const dur = ev.end ? (ev.end.date ? toMs(ev.end.wall, AGENDA_TZ) : msOf(ev.end)) - msOf(s) : ev.duration ?? 0;
  endMs = a + Math.max(0, dur);
  // chevauche la fenêtre (un événement sans durée : son début est dans la fenêtre)
  if (a >= to || (endMs > a ? endMs <= from : a < from)) return null;
  return {
    uid, title: ev.title, location: ev.location, description: ev.description,
    start: fmtWall(wallOf(a, AGENDA_TZ)), end: fmtWall(wallOf(endMs, AGENDA_TZ)), allDay: false, stamp: ev.stamp,
  };
}

/**
 * Événements d'un agenda ICS entre `fromMs` et `toMs` (instants, millisecondes ; absents = sans limite),
 * triés par début. Les événements annulés (STATUS:CANCELLED) sont ignorés.
 */
export function parseIcs(ics: string, fromMs?: number | null, toMsLimit?: number | null): AgendaEvent[] {
  const from = fromMs ?? -Infinity;
  const to = toMsLimit ?? Infinity;
  // fuseaux du fichier, avant de lire les dates des événements
  const lines = unfoldLines(ics);
  fileZones = readZones(lines);
  const wr = /^X-WR-TIMEZONE(?:;[^:]*)?:(.+)$/m.exec(lines.join('\n'))?.[1]?.trim();
  fileDefault = AGENDA_TZ;
  fileDefault = wr ? resolveZone(wr) : AGENDA_TZ;
  const raw = rawEvents(ics).filter((e) => e.start);
  // occurrences modifiées : par UID puis date de l'occurrence d'origine
  const overrides = new Map<string, Map<string, RawEvent>>();
  for (const e of raw) {
    if (!e.recurrenceId) continue;
    const m = overrides.get(e.uid) ?? new Map<string, RawEvent>();
    m.set(keyOf(e.recurrenceId), e);
    overrides.set(e.uid, m);
  }
  const out: AgendaEvent[] = [];
  const seen = new Set<string>();
  const add = (x: AgendaEvent | null) => { if (x && !seen.has(x.uid)) { seen.add(x.uid); out.push(x); } };
  const masters = new Set<string>();
  for (const e of raw) {
    if (e.recurrenceId) continue;
    const uid = e.uid || `sans-uid-${ymdOf(e.start!.wall)}-${e.title}`;
    masters.add(e.uid);
    if (e.status === 'CANCELLED') continue;
    const occ = e.rrule ? expand(e, to === Infinity ? Date.now() + 2 * 365 * 86400000 : to) : null;
    if (!occ) { add(finish(e, e.start!, uid, from, to)); continue; }
    const ex = new Set(e.exdates.map(keyOf));
    const ov = overrides.get(e.uid);
    for (const o of occ) {
      if (ex.has(o.key)) continue;
      const id = `${uid}#${o.key}`;
      const mod = ov?.get(o.key);
      if (mod) { if (mod.status !== 'CANCELLED') add(finish(mod, mod.start!, id, from, to)); continue; }
      add(finish(e, o.start, id, from, to));
    }
  }
  // occurrence modifiée sans son événement principal dans le fichier
  for (const e of raw) {
    if (!e.recurrenceId || masters.has(e.uid) || e.status === 'CANCELLED') continue;
    add(finish(e, e.start!, `${e.uid}#${keyOf(e.recurrenceId)}`, from, to));
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.uid.localeCompare(b.uid));
}
