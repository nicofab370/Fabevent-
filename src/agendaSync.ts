import { currentWorkspace, db, getSettings } from './db';
import type { AgendaEvent } from './ics';
import { serverScript } from './mailer';
import type { Contact, PrestaDay, Prestation } from './types';
import { prestaDates, statusAfterEnd } from './prestations';
import { fold, nowIso, uid, ymd } from './utils';

/*
 * Mes prestations : import de l'agenda du propriétaire (Google Agenda, adresse secrète iCal).
 * Le serveur FabEvent lit l'agenda (api/agenda.php : le navigateur ne peut pas, CORS) ; chaque événement devient
 * une presta « à trier » que le propriétaire classe ensuite (presta chez tel client, ou perso → ignorée).
 *
 * Règles de mise à jour (planAgendaSync, pur, testé) :
 *  - nouvel événement → presta { source 'agenda', agendaUid, status 'a_trier', title, location, start, end, days } ;
 *  - événement connu (même agendaUid, quel que soit le statut) : jamais de doublon. Dates / lieu / titre mis à jour
 *    seulement si la presta est 'a_trier' ou 'planifiee' ET que l'événement a changé (stamp) ;
 *    'ignoree' ne réapparaît jamais ; 'a_completer', 'completee', 'facturee' ne sont jamais touchées ;
 *  - événement disparu de l'agenda (dans la fenêtre lue) : la presta est supprimée seulement si elle est 'a_trier'
 *    ou si c'est un job créé automatiquement que je n'ai pas encore confirmé (agendaAuto).
 * Mode « tout est un job » (réglage presta.agendaMode, défaut) : chaque événement devient directement un job
 * (planifié, ou à compléter s'il est fini), relié au client deviné (guessClient), marqué agendaAuto ; les jobs
 * douteux (sans client ou au titre perso : isDoubtful) sont proposés à la suppression dans « Mes prestations ».
 */

/** fenêtre lue : 60 jours passés → 180 jours à venir */
export const AGENDA_PAST_DAYS = 60;
export const AGENDA_FUTURE_DAYS = 180;
/** une presta d'agenda couvre au plus 62 jours (événement de plusieurs mois : seuls les premiers jours) */
const MAX_DAYS = 62;

export interface AgendaSyncResult { added: number; updated: number; removed: number; errors?: string[] }

const hhmm = (s: string) => s.slice(11, 16);
const addDay = (d: string, n: number) => { const x = new Date(`${d}T12:00`); x.setDate(x.getDate() + n); return ymd(x); };

/**
 * Journées d'un événement : une par jour, du jour de début au jour de fin.
 *  - journée entière : sans heures ;
 *  - avec heures : chaque jour de l'heure de début à l'heure de fin ; une fin avant (ou à) l'heure de début
 *    = fin le lendemain (nuit) : le dernier jour n'est pas compté.
 * `keep` : journées existantes, reprises pour la même date (identifiant et saisies gardés, heures mises à jour).
 */
export function eventDays(ev: Pick<AgendaEvent, 'start' | 'end' | 'allDay'>, keep: PrestaDay[] = []): PrestaDay[] {
  const d0 = ev.start.slice(0, 10), d1 = (ev.end || ev.start).slice(0, 10);
  const dates: string[] = [];
  for (let d = d0; d <= d1 && dates.length < MAX_DAYS; d = addDay(d, 1)) dates.push(d);
  const st = ev.allDay ? undefined : hhmm(ev.start);
  const en = ev.allDay || !ev.end ? undefined : hhmm(ev.end);
  if (!ev.allDay && dates.length > 1 && en && st && en <= st) dates.pop();
  if (!dates.length) dates.push(d0);
  const byDate = new Map(keep.map((k) => [k.date, k]));
  return dates.map((date) => {
    const old = byDate.get(date);
    const day: PrestaDay = { ...(old || {}), id: old?.id || uid(), date };
    if (st && en !== st) { day.start = st; day.end = en; } else if (st) { day.start = st; delete day.end; } else { delete day.start; delete day.end; }
    return day;
  });
}

/** Nouvelle presta « à trier » pour un événement. */
export function prestaFromEvent(ev: AgendaEvent, now = nowIso()): Prestation {
  return {
    id: uid(), createdAt: now, updatedAt: now, title: ev.title || '(sans titre)', location: ev.location || undefined,
    start: ev.start, end: ev.end || ev.start, days: eventDays(ev), status: 'a_trier', source: 'agenda',
    agendaUid: ev.uid, agendaStamp: ev.stamp, notes: ev.description || undefined,
  };
}

export interface AgendaPlan extends AgendaSyncResult {
  /** prestas à créer ou à réécrire */
  put: Prestation[];
  /** identifiants des prestas à supprimer */
  remove: string[];
}

/**
 * Ce que la lecture de l'agenda change dans les prestas (sans rien écrire).
 * `existing` : toutes les prestas (seules celles qui ont un agendaUid sont regardées) ;
 * `window` : dates (AAAA-MM-JJ, incluses) lues dans l'agenda — un événement disparu n'est cherché que là.
 */
export interface AgendaSyncOptions {
  /** 'jobs' : tout événement devient un job relié au client deviné ; 'trier' (défaut ici) : à trier un par un */
  mode?: 'jobs' | 'trier';
  contacts?: Contact[];
  /** prestas déjà classées (apprentissage du client par lieu ou titre) */
  history?: Prestation[];
  /** heure de référence pour « fini ou pas » */
  at?: Date;
  /** agendas des sociétés lus avec succès */
  companies?: CompanyFeed[];
  /** mon agenda a été lu (faux : pas d'agenda réglé ou lecture ratée → ses prestas ne sont pas retirées) */
  ownRead?: boolean;
}

/** Job automatique : client deviné, planifié (ou à compléter s'il est fini), à confirmer. */
function autoJob(p: Prestation, opts: AgendaSyncOptions): Prestation {
  const guess = p.contactId ? undefined : guessClient(p.title, opts.contacts || [], p.location || '', opts.history || []);
  const base: Prestation = { ...p, contactId: p.contactId || guess?.id, agendaAuto: true };
  return { ...base, status: statusAfterEnd({ ...base, status: 'planifiee' }, opts.at) };
}

/** agenda d'une société lu avec succès : ses événements */
export interface CompanyFeed { id: string; contactId: string; events: AgendaEvent[] }

/* ---------- indisponibilités, étapes d'un job ---------- */

/** mots d'une indisponibilité (marquée dans l'agenda d'une société ou dans le mien) : jamais un job */
const UNAVAILABLE = ['indispo', 'indisponible', 'indisponibles', 'indisponibilite', 'indisponibilites', 'unavailable', 'not available',
  'non disponible', 'pas dispo', 'pas disponible', 'absent', 'absente', 'absence', 'day off', 'jour off', 'conge', 'conges',
  'blocked', 'bloque', 'bloquee', 'niet beschikbaar', 'onbeschikbaar', 'afwezig', 'verlof', 'busy', 'occupe', 'occupee', 'prive', 'private', 'unavailability'];

/** Événement qui marque une indisponibilité (« Indispo », « Pas dispo », « Absent », « Busy »…). */
export function isUnavailability(ev: Pick<AgendaEvent, 'title'>): boolean {
  const t = ` ${words(ev.title || '')} `;
  return UNAVAILABLE.some((k) => t.includes(` ${k} `));
}

/** étapes d'un job dans l'agenda d'une société (le mot est retiré du titre pour regrouper les étapes du même job) */
const PHASES: [string, string[]][] = [
  ['Démontage', ['demontage', 'demonte', 'afbouw', 'load out', 'loadout', 'get out', 'strike', 'teardown', 'rangement', 'derig', 'de rig']],
  ['Montage', ['montage', 'premontage', 'pre montage', 'monte', 'setup', 'set up', 'build up', 'build', 'opbouw', 'load in', 'loadin', 'get in', 'installation', 'install', 'rig', 'rigging']],
  ['Répétition', ['repetition', 'repetitions', 'repet', 'rehearsal', 'raccord', 'raccords', 'balance', 'balances', 'soundcheck', 'filage']],
  ['Presta', ['prestation', 'presta', 'show', 'live', 'exploitation', 'exploit', 'event', 'evenement', 'concert', 'jour j', 'operation']],
];
const STEP_NOISE = /\b(j|d|day|jour|dag)\s?\d{1,2}\b|\b\d{1,2}\s?\/\s?\d{1,2}\b/g;

/** Étape d'un événement de société (« Montage », « Démontage »…), ou undefined. */
export function phaseOf(title: string): string | undefined {
  const t = ` ${words(title)} `;
  for (const [label, keys] of PHASES) if (keys.some((k) => t.includes(` ${k} `))) return label;
  return undefined;
}

/** Nom du job sans l'étape ni le numéro de jour : « Montage – Festival X (J1) » → « festival x ». */
export function jobKey(title: string): string {
  let t = ` ${words(title).replace(STEP_NOISE, ' ')} `;
  for (const [, keys] of PHASES) for (const k of keys) t = t.split(` ${k} `).join(' ');
  return t.replace(/\s+/g, ' ').trim();
}

/** Les étapes d'un même job (même nom, dates proches : montage, presta, démontage) regroupées. */
export function groupCompanyEvents(events: AgendaEvent[]): AgendaEvent[][] {
  const groups: { key: string; last: string; evs: AgendaEvent[] }[] = [];
  for (const ev of [...events].sort((a, b) => a.start.localeCompare(b.start) || a.uid.localeCompare(b.uid))) {
    const key = jobKey(ev.title || '');
    const d0 = ev.start.slice(0, 10), d1 = (ev.end || ev.start).slice(0, 10);
    // même nom à 2 jours près ; une étape sans nom (« Montage ») va au job voisin (1 jour)
    const near = (g: { last: string }, gap: number) => d0 <= addDay(g.last, gap);
    const g = [...groups].reverse().find((x) => x.key && key && x.key === key && near(x, 2))
      || (!key ? [...groups].reverse().find((x) => near(x, 1)) : [...groups].reverse().find((x) => !x.key && near(x, 1)));
    if (g) { g.evs.push(ev); if (!g.key) g.key = key; if (d1 > g.last) g.last = d1; } else groups.push({ key, last: d1, evs: [ev] });
  }
  return groups.map((g) => g.evs);
}

const minutes = (h?: string) => (h ? Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5)) : NaN);
const fmtMin = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Ce qu'un job de société donne à la presta : intitulé, lieu, journées aux horaires exacts, références, version. */
export function companyJob(feed: Pick<CompanyFeed, 'id'>, evs: AgendaEvent[], keep: PrestaDay[] = []) {
  const main = evs.find((e) => !phaseOf(e.title) || phaseOf(e.title) === 'Presta') || evs[0];
  const strip = (t: string) => t.replace(new RegExp(`\\b(${PHASES.flatMap(([, k]) => k).join('|')})\\b`, 'gi'), '').replace(/^[\s\-–—:|·/]+|[\s\-–—:|·/]+$/g, '').replace(/\s{2,}/g, ' ').trim();
  const title = (main.title && (!phaseOf(main.title) ? main.title : strip(main.title))) || strip(evs[0].title || '') || evs[0].title || '(sans titre)';
  // une journée par date : du début le plus tôt à la fin la plus tardive (fin avant le début = le lendemain)
  const byDate = new Map<string, { s?: number; e?: number; labels: string[] }>();
  for (const ev of evs) {
    const ph = phaseOf(ev.title || '');
    for (const d of eventDays(ev)) {
      const x = byDate.get(d.date) || { labels: [] };
      const s = minutes(d.start); let e = minutes(d.end);
      if (Number.isFinite(s)) { x.s = x.s === undefined ? s : Math.min(x.s, s); if (Number.isFinite(e)) { if (e <= s) e += 1440; x.e = x.e === undefined ? e : Math.max(x.e, e); } }
      if (ph && !x.labels.includes(ph)) x.labels.push(ph);
      byDate.set(d.date, x);
    }
  }
  const old = new Map(keep.map((k) => [k.date, k]));
  const days: PrestaDay[] = [...byDate.keys()].sort().map((date) => {
    const x = byDate.get(date)!;
    const day: PrestaDay = { ...(old.get(date) || {}), id: old.get(date)?.id || uid(), date };
    delete day.start; delete day.end;
    // étape saisie à la main : gardée telle quelle
    if (!day.labelManual) delete day.label;
    if (x.s !== undefined) { day.start = fmtMin(x.s); if (x.e !== undefined && x.e !== x.s) day.end = fmtMin(x.e); }
    if (x.labels.length && !day.labelManual) day.label = x.labels.join(' + ');
    return day;
  });
  const sorted = [...evs].sort((a, b) => a.start.localeCompare(b.start));
  const end = sorted.reduce((m, e) => ((e.end || e.start) > m ? (e.end || e.start) : m), sorted[0].end || sorted[0].start);
  const refs = evs.map((e) => `co:${feed.id}:${e.uid}`);
  const stamp = hash(evs.map((e) => `${e.uid}@${e.stamp}|${e.title}|${e.start}|${e.end}|${e.location}`).sort().join('\n'));
  return { title, location: (main.location || evs.find((e) => e.location)?.location || '') || undefined, days, start: sorted[0].start, end, refs, stamp, description: main.description || '' };
}

/** empreinte courte et stable (identifiants déterministes : deux appareils créent la même presta, pas deux) */
function hash(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
/**
 * date de modification d'une presta CRÉÉE par la lecture de l'agenda : très ancienne. Même identifiant sur tous les
 * appareils ; si un autre appareil l'a déjà (remplie, validée…), sa version l'emporte toujours sur celle-ci.
 */
export const AUTO_STAMP = '2000-01-01T00:00:00.000Z';
/** identifiant d'une presta créée depuis l'agenda : le même sur tous les appareils */
export const agendaPrestaId = (ref: string) => `ag-${hash(ref)}`;

/* ---------- plan ---------- */

const RANK: Record<string, number> = { facturee: 6, completee: 5 };
/** la presta à garder parmi des doublons : la plus avancée, puis celle que j'ai confirmée, puis la plus récente */
function rank(p: Prestation): number {
  if (RANK[p.status]) return RANK[p.status];
  if (p.status === 'a_trier') return 1;
  return p.agendaAuto ? 2 : 4;
}
const deletable = (p: Prestation) => p.status !== 'completee' && p.status !== 'facturee' && !p.completedAt && !p.docId;
const refsOf = (p: Prestation) => [p.agendaUid, ...(p.agendaLinks || [])].filter((x): x is string => !!x);
const overlaps = (a: string[], b: string[]) => { const s = new Set(a); return b.some((d) => s.has(d)); };

export function planAgendaSync(existing: Prestation[], events: AgendaEvent[], window: { from: string; to: string }, now = nowIso(), opts: AgendaSyncOptions = {}): AgendaPlan {
  const plan: AgendaPlan = { put: [], remove: [], added: 0, updated: 0, removed: 0 };
  const jobs = opts.mode === 'jobs';
  /** suit encore l'agenda : à trier, ou job automatique pas encore confirmé */
  const follows = (p: Prestation) => !p.removed && (p.status === 'a_trier' || (!!p.agendaAuto && (p.status === 'planifiee' || p.status === 'a_completer')));
  const updatable = (p: Prestation) => !p.removed && (p.status === 'a_trier' || p.status === 'planifiee' || (p.status === 'a_completer' && !p.completedAt));
  const live = new Map<string, Prestation>();
  for (const p of existing) live.set(p.id, p);
  const dirty = new Set<string>();
  const removed = new Set<string>();
  const save = (p: Prestation) => { live.set(p.id, p); dirty.add(p.id); };
  /*
   * Mise à jour automatique : la date de modification (updatedAt) n'est PAS changée. Une copie en retard (autre onglet,
   * appli installée + navigateur, lecture de l'agenda avant la synchro) ne peut donc jamais l'emporter sur une presta
   * que j'ai remplie entre-temps : le serveur garde la version la plus récente, la mienne.
   * Retrait (événement disparu, doublon) : masquée (removed), pas effacée — pour la même raison.
   */
  const drop = (id: string) => { if (!removed.has(id)) { removed.add(id); plan.removed++; } };
  const link = (p: Prestation, refs: string[]) => {
    const add = refs.filter((r) => r !== p.agendaUid && !(p.agendaLinks || []).includes(r));
    if (add.length) save({ ...p, agendaLinks: [...(p.agendaLinks || []), ...add] });
    return live.get(p.id)!;
  };
  const byRef = new Map<string, string>();
  const active = () => [...live.values()].filter((p) => !removed.has(p.id));

  // 0. doublons déjà là (même événement importé deux fois, par deux appareils à la fois…) : un seul est gardé
  {
    const groups = new Map<string, Prestation[]>();
    for (const p of existing) if (!p.removed) for (const r of refsOf(p)) groups.set(r, [...(groups.get(r) || []), p]);
    for (const list of groups.values()) {
      const ps = list.filter((p) => !removed.has(p.id));
      if (ps.length < 2) continue;
      const keep = [...ps].sort((a, b) => rank(b) - rank(a) || (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0];
      for (const o of ps) {
        if (o.id === keep.id || !deletable(o)) continue;
        link(live.get(keep.id)!, refsOf(o));
        drop(o.id);
      }
    }
    // job automatique pas encore confirmé, alors que j'ai déjà la même presta (même client, mêmes jours) : fusionné
    for (const p of active()) {
      if (!follows(p) || !p.contactId || removed.has(p.id)) continue;
      const q = active().find((x) => x.id !== p.id && !follows(x) && !x.removed && x.status !== 'ignoree' && !x.agendaUid && x.contactId === p.contactId && overlaps(prestaDates(x), prestaDates(p)));
      if (q) { link(q, refsOf(p)); drop(p.id); }
    }
    // une presta visible d'abord ; masquée (supprimée par moi, ou retirée de l'agenda) seulement s'il n'y en a pas d'autre
    for (const p of active()) if (!p.removed) for (const r of refsOf(p)) if (!byRef.has(r)) byRef.set(r, p.id);
    for (const p of active()) if (p.removed) for (const r of refsOf(p)) if (!byRef.has(r)) byRef.set(r, p.id);
  }
  const found = (refs: string[]) => {
    for (const r of refs) {
      const id = byRef.get(r);
      if (!id || removed.has(id)) continue;
      const p = live.get(id)!;
      // retirée parce qu'elle avait disparu de l'agenda, et la revoilà : elle réapparaît (supprimée par moi : non)
      if (p.removed && p.agendaGone) { const back = { ...p }; delete back.removed; delete back.agendaGone; save(back); return back; }
      return p;
    }
    return undefined;
  };
  const register = (p: Prestation) => { for (const r of refsOf(p)) byRef.set(r, p.id); };

  // 1. agendas des sociétés : intitulé et horaires exacts ; les étapes d'un job (montage, presta, démontage) = une presta
  const coSeen = new Set<string>();
  for (const feed of opts.companies || []) {
    for (const evs of groupCompanyEvents(feed.events.filter((e) => e.uid && !isUnavailability(e)))) {
      const job = companyJob(feed, evs);
      job.refs.forEach((r) => coSeen.add(r));
      const dates = job.days.map((d) => d.date);
      let target = found(job.refs);
      // même client, mêmes jours : c'est la même presta (créée à la main, ou depuis mon agenda)
      if (!target) {
        const cands = active().filter((p) => overlaps(prestaDates(p), dates)
          && (p.contactId === feed.contactId || (!p.contactId && !!p.agendaUid && !p.agendaCompany && follows(p) && !looksPersonal(p.title || ''))));
        target = cands.find((p) => p.agendaCompany === feed.id) || cands.find((p) => p.contactId === feed.contactId && !follows(p)) || cands[0];
        // les autres jobs automatiques de ces jours-là (mon agenda découpé en plusieurs événements) : fusionnés dedans
        if (target) for (const o of cands) if (o.id !== target.id && follows(o) && deletable(o)) { target = link(target, refsOf(o)); drop(o.id); }
      }
      if (target) {
        target = link(target, job.refs);
        if (updatable(target) && target.agendaCoStamp !== job.stamp) {
          const j = companyJob(feed, evs, target.days);
          const changed = target.title !== j.title || target.start !== j.start || target.end !== j.end || JSON.stringify(target.days) !== JSON.stringify(j.days);
          let next: Prestation = { ...target, title: j.title, location: j.location || target.location, start: j.start, end: j.end, days: j.days,
            contactId: target.contactId || feed.contactId, agendaCompany: feed.id, agendaCoStamp: j.stamp };
          if (next.status === 'a_trier') next = { ...next, agendaAuto: true, status: statusAfterEnd({ ...next, status: 'planifiee' }, opts.at) };
          save(next);
          if (changed) plan.updated++;
        } else if (target.agendaCompany !== feed.id && !target.removed) save({ ...target, agendaCompany: feed.id });
        register(live.get(target.id)!);
        continue;
      }
      const base: Prestation = {
        id: agendaPrestaId(job.refs[0]), createdAt: now, updatedAt: AUTO_STAMP, title: job.title, location: job.location, start: job.start, end: job.end,
        days: job.days, status: 'planifiee', source: 'agenda', contactId: feed.contactId, agendaAuto: true,
        agendaLinks: job.refs, agendaCompany: feed.id, agendaCoStamp: job.stamp, notes: job.description || undefined,
      };
      const n = { ...base, status: statusAfterEnd(base, opts.at) };
      save(n); register(n); plan.added++;
    }
  }

  // 2. mon agenda
  const seen = new Set<string>();
  for (const ev of events) {
    if (!ev.uid || seen.has(ev.uid) || isUnavailability(ev)) continue;
    seen.add(ev.uid);
    let p = found([ev.uid]);
    if (!p) {
      const dates = eventDays(ev).map((d) => d.date);
      const guess = guessClient(ev.title, opts.contacts || [], ev.location || '', opts.history || []);
      // déjà dans l'agenda d'une société (même client ou client inconnu), ou presta déjà encodée pour ce client ces jours-là
      const same = (looksPersonal(ev.title) ? undefined : active().find((x) => x.agendaCompany && overlaps(prestaDates(x), dates) && (!guess || x.contactId === guess.id)))
        || (guess ? active().find((x) => !x.agendaUid && x.contactId === guess.id && !x.removed && overlaps(prestaDates(x), dates)) : undefined);
      if (same) { register(link(same, [ev.uid])); continue; }
      const n0 = { ...prestaFromEvent(ev, now), id: agendaPrestaId(ev.uid), updatedAt: AUTO_STAMP };
      const n = jobs ? autoJob(n0, opts) : n0;
      save(n); register(n); plan.added++;
      continue;
    }
    // presta reliée autrement (créée à la main, ou par l'agenda d'une société) : l'agenda de la société décide
    if (p.agendaUid !== ev.uid || p.agendaCompany) continue;
    if (p.status !== 'planifiee' && !follows(p)) continue;
    // mode « tout est un job » : un événement encore à trier devient un job ; un job automatique sans client
    // est relié dès que le client devient reconnaissable (mots-clés ajoutés, nouveau contact…)
    const promote = jobs && (p.status === 'a_trier' || (!!p.agendaAuto && !p.contactId && !!guessClient(p.title, opts.contacts || [], p.location || '', opts.history || [])));
    if (!promote && (p.agendaStamp || '') === (ev.stamp || '')) continue;
    const title = ev.title || '(sans titre)', location = ev.location || undefined, end = ev.end || ev.start;
    const moved = p.start !== ev.start || p.end !== end;
    const changed = moved || p.title !== title || (p.location || undefined) !== location;
    const next: Prestation = { ...p, agendaStamp: ev.stamp };
    if (changed) {
      next.title = title; next.location = location; next.start = ev.start; next.end = end;
      if (moved) next.days = eventDays(ev, p.days);
      plan.updated++;
    }
    save(promote ? autoJob(next, opts) : next);
  }

  // 3. disparus de l'agenda (dans la fenêtre lue, et seulement des agendas bien lus) : retirés s'ils suivaient l'agenda
  const read = new Set((opts.companies || []).map((f) => f.id));
  const ownRead = opts.ownRead !== false;
  for (const p of active()) {
    if (!follows(p)) continue;
    const refs = refsOf(p);
    if (!refs.length) continue;
    const alive = refs.some((r) => {
      if (r.startsWith('co:')) return coSeen.has(r) || !read.has(r.split(':')[1]);
      return seen.has(r) || !ownRead;
    });
    if (alive) continue;
    const d = p.start.slice(0, 10);
    if (d < window.from || d > window.to) continue;
    drop(p.id);
  }
  plan.put = [...new Set([...dirty, ...removed])].map((id) => (removed.has(id) ? { ...live.get(id)!, removed: true, agendaGone: true } : live.get(id)!));
  plan.remove = [];
  return plan;
}

/* ---------- client suggéré ---------- */

/** formes juridiques ignorées dans le nom d'une société (« Fabri SRL » = « Fabri ») */
const LEGAL = new Set(['sa', 'sprl', 'srl', 'bv', 'bvba', 'nv', 'asbl', 'vzw', 'sarl', 'sas', 'sasu', 'eurl', 'gmbh', 'ltd', 'llc', 'inc', 'scrl', 'sc', 'snc', 'scs', 'srls', 'cv', 'cvba', 'ag']);
const words = (s: string) => fold(s).replace(/[^a-z0-9]+/g, ' ').trim();

/** Nom de société tel qu'il est cherché dans un texte (sans accents, ponctuation ni forme juridique), ou '' */
function companyKey(company: string): string {
  const w = words(company).split(' ').filter(Boolean);
  while (w.length > 1 && LEGAL.has(w[w.length - 1])) w.pop();
  while (w.length > 1 && LEGAL.has(w[0])) w.shift();
  const k = w.join(' ');
  return k.length >= 3 || /\d/.test(k) ? k : '';
}

/**
 * Client probable d'un événement : la société (contact client, sous-traitant, fournisseur ou autre — pas un lieu)
 * dont le nom apparaît en mots entiers dans le titre, sinon dans le lieu ; insensible à la casse et aux accents.
 * Plusieurs : le nom le plus long ; à égalité, celui qui a des règles de presta.
 */
export function guessClient(title: string, contacts: Contact[], location = '', history: Pick<Prestation, 'title' | 'location' | 'contactId' | 'status'>[] = []): Contact | undefined {
  const t = ` ${words(title)} `, l = ` ${words(location)} `;
  let best: { c: Contact; score: number } | undefined;
  const offer = (c: Contact, score: number) => { if (!best || score > best.score) best = { c, score }; };
  for (const c of contacts) {
    if (c.type === 'lieu' || !c.company) continue;
    // nom de la société, puis les mots-clés d'agenda du client (« Forest National, AB »)
    const keys = [companyKey(c.company), ...(c.prestaRules?.agendaKeywords || '').split(/[,;\n]/).map((k) => words(k)).filter((k) => k.length >= 2)].filter(Boolean);
    for (const k of keys) {
      const inTitle = t.includes(` ${k} `), inLoc = !inTitle && l.includes(` ${k} `);
      if (!inTitle && !inLoc) continue;
      offer(c, (inTitle ? 10000 : 1000) + k.length * 10 + (c.prestaRules ? 1 : 0));
    }
  }
  // apprentissage : même titre ou même lieu qu'une presta déjà reliée à un client (la plus fréquente l'emporte)
  if (history.length) {
    const byId = new Map(contacts.map((c) => [c.id, c]));
    const tw = words(title), lw = words(location);
    const votes = new Map<string, number>();
    for (const h of history) {
      if (!h.contactId || h.status === 'ignoree' || h.status === 'a_trier' || !byId.has(h.contactId)) continue;
      const sameTitle = tw.length >= 3 && words(h.title || '') === tw;
      const sameLoc = lw.length >= 4 && words(h.location || '') === lw;
      if (sameTitle || sameLoc) votes.set(h.contactId, (votes.get(h.contactId) || 0) + (sameTitle ? 5000 : 500));
    }
    for (const [id, v] of votes) offer(byId.get(id)!, Math.min(v, 9000));
  }
  return best?.c;
}

/** mots d'un événement perso (rendez-vous, famille, loisirs) : ce n'est sans doute pas un job */
const PERSONAL = ['perso', 'prive', 'anniversaire', 'anniv', 'birthday', 'medecin', 'docteur', 'dentiste', 'kine', 'osteo', 'hopital',
  'vacances', 'conge', 'conges', 'ferie', 'resto', 'restaurant', 'diner', 'souper', 'dejeuner', 'apero', 'bbq', 'coiffeur', 'garage',
  'controle technique', 'banque', 'notaire', 'comptable', 'ecole', 'creche', 'reunion de parents', 'sport', 'foot', 'tennis', 'padel',
  'gym', 'fitness', 'piscine', 'mariage', 'bapteme', 'communion', 'enterrement', 'famille', 'maman', 'papa', 'parents', 'enfants', 'rappel'];

/** Titre d'un événement perso probable (« Dentiste », « Anniv maman »…). */
export function looksPersonal(title: string): boolean {
  const t = ` ${words(title)} `;
  return PERSONAL.some((k) => t.includes(` ${k} `));
}

/** Job de l'agenda à vérifier (mode « tout est un job ») : pas encore confirmé, et sans client ou au titre perso. */
export function isDoubtful(p: Pick<Prestation, 'agendaAuto' | 'contactId' | 'title' | 'status'>): boolean {
  return !!p.agendaAuto && (p.status === 'planifiee' || p.status === 'a_completer') && (!p.contactId || looksPersonal(p.title || ''));
}

/* ---------- lecture par le serveur ---------- */

let running: Promise<AgendaSyncResult> | null = null;

/**
 * Lit l'agenda (par le serveur FabEvent) et met à jour les prestas. Un seul appel à la fois (les appels pendant
 * une lecture reçoivent son résultat). Lève une Error au message clair (pas de serveur, pas d'agenda, agenda refusé…).
 */
export function syncAgenda(opts: { pastDays?: number; futureDays?: number } = {}): Promise<AgendaSyncResult> {
  if (!running) running = doSync(opts).finally(() => { running = null; });
  return running;
}

/** Lit un agenda par le serveur (mon agenda, ou celui d'une société : `feed`). */
async function fetchAgenda(url: string, body: { url?: string; feed?: string; from: string; to: string }): Promise<AgendaEvent[]> {
  const ws = currentWorkspace();
  let r: Response;
  try {
    // adresse réglée sur cet appareil : envoyée (le réglage n'est peut-être pas encore synchronisé) ; sinon le serveur
    // prend celle des réglages synchronisés
    r = body.url
      ? await fetch(`${url}?ws=${encodeURIComponent(ws)}`, { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws, url: body.url, company: !!body.feed, from: body.from, to: body.to }) })
      : await fetch(`${url}?ws=${encodeURIComponent(ws)}&from=${body.from}&to=${body.to}${body.feed ? `&feed=${encodeURIComponent(body.feed)}` : ''}`, { credentials: 'include', cache: 'no-store' });
  } catch { throw new Error('Serveur injoignable (hors ligne ?).'); }
  const j = await r.json().catch(() => ({} as Record<string, unknown>)) as { ok?: boolean; events?: AgendaEvent[]; detail?: string; error?: string };
  if (!r.ok || !j.ok) {
    throw new Error(j.detail || (r.status === 401 ? 'Connecte-toi au serveur FabEvent pour lire l’agenda.'
      : r.status === 403 ? 'Seul un administrateur peut lire l’agenda.'
      : r.status === 404 && !j.error ? 'Lecture de l’agenda indisponible : déposer api/agenda.php sur le serveur.'
      : 'Agenda illisible pour l’instant.'));
  }
  return Array.isArray(j.events) ? j.events : [];
}

async function doSync(opts: { pastDays?: number; futureDays?: number }): Promise<AgendaSyncResult> {
  const url = serverScript('agenda.php');
  if (!url) throw new Error('La lecture de l’agenda passe par le serveur FabEvent (Paramètres → Synchronisation).');
  const today = new Date();
  const from = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (opts.pastDays ?? AGENDA_PAST_DAYS)));
  const to = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + (opts.futureDays ?? AGENDA_FUTURE_DAYS)));
  const presta = (await getSettings()).presta || {};
  const own = presta.agendaUrl?.trim();
  const feeds = (presta.companyAgendas || []).filter((f) => f.url?.trim() && f.contactId);
  const errors: string[] = [];
  // mon agenda et ceux des sociétés en même temps ; un agenda illisible n'empêche pas les autres
  const [mine, ...cos] = await Promise.all([
    own ? fetchAgenda(url, { url: own, from, to }).then((e) => e, (e: Error) => { errors.push(`Mon agenda : ${e.message}`); return null; }) : Promise.resolve(null),
    ...feeds.map((f) => fetchAgenda(url, { url: f.url.trim(), feed: f.id, from, to }).then((events): CompanyFeed => ({ id: f.id, contactId: f.contactId, events }), (e: Error) => { errors.push(`Agenda ${f.label || 'd’une société'} : ${e.message}`); return null; })),
  ]);
  const companies = cos.filter((x): x is CompanyFeed => !!x);
  if (!mine && !companies.length) throw new Error(errors[0]?.replace(/^Mon agenda : /, '') || 'Aucun agenda réglé : Paramètres → Mes prestations.');
  // lecture de l'agenda = changement automatique : sur cet appareil seulement, jamais envoyé au serveur (chaque appareil
  // lit l'agenda lui-même ; mêmes identifiants partout). Ce que j'enregistre ensuite dans une presta, lui, est envoyé.
  const res = await db.transaction('rw', db.prestations, db.settings, db.contacts, async (tx) => {
    (tx as unknown as { __remote: boolean }).__remote = true;
    const [all, contacts, st] = await Promise.all([db.prestations.toArray(), db.contacts.toArray(), getSettings()]);
    const plan = planAgendaSync(all, mine || [], { from, to }, nowIso(), { mode: st.presta?.agendaMode || 'jobs', contacts, history: all, companies, ownRead: !!mine });
    if (plan.put.length) await db.prestations.bulkPut(plan.put);
    if (plan.remove.length) await db.prestations.bulkDelete(plan.remove);
    // seulement l'heure de lecture : jamais une fiche entière recréée à partir des valeurs par défaut
    const s = await db.settings.get('main');
    if (s) await db.settings.update('main', { presta: { ...s.presta, agendaSyncedAt: nowIso() } });
    return { added: plan.added, updated: plan.updated, removed: plan.removed, errors: errors.length ? errors : undefined };
  });
  return res;
}
