import { currentWorkspace, db, getSettings } from './db';
import type { AgendaEvent } from './ics';
import { serverScript } from './mailer';
import type { Contact, PrestaDay, Prestation } from './types';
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
 *  - événement disparu de l'agenda (dans la fenêtre lue) : la presta est supprimée seulement si elle est 'a_trier'.
 */

/** fenêtre lue : 60 jours passés → 180 jours à venir */
export const AGENDA_PAST_DAYS = 60;
export const AGENDA_FUTURE_DAYS = 180;
/** une presta d'agenda couvre au plus 62 jours (événement de plusieurs mois : seuls les premiers jours) */
const MAX_DAYS = 62;

export interface AgendaSyncResult { added: number; updated: number; removed: number }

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
export function planAgendaSync(existing: Prestation[], events: AgendaEvent[], window: { from: string; to: string }, now = nowIso()): AgendaPlan {
  const plan: AgendaPlan = { put: [], remove: [], added: 0, updated: 0, removed: 0 };
  const known = new Map<string, Prestation>();
  for (const p of existing) if (p.agendaUid && !known.has(p.agendaUid)) known.set(p.agendaUid, p);
  const seen = new Set<string>();
  for (const ev of events) {
    if (!ev.uid || seen.has(ev.uid)) continue;
    seen.add(ev.uid);
    const p = known.get(ev.uid);
    if (!p) { plan.put.push(prestaFromEvent(ev, now)); plan.added++; continue; }
    if (p.status !== 'a_trier' && p.status !== 'planifiee') continue;
    if ((p.agendaStamp || '') === (ev.stamp || '')) continue;
    const title = ev.title || '(sans titre)', location = ev.location || undefined, end = ev.end || ev.start;
    const moved = p.start !== ev.start || p.end !== end;
    const changed = moved || p.title !== title || (p.location || undefined) !== location;
    const next: Prestation = { ...p, agendaStamp: ev.stamp, updatedAt: now };
    if (changed) {
      next.title = title; next.location = location; next.start = ev.start; next.end = end;
      if (moved) next.days = eventDays(ev, p.days);
      plan.updated++;
    }
    plan.put.push(next);
  }
  for (const p of existing) {
    if (!p.agendaUid || p.status !== 'a_trier' || seen.has(p.agendaUid)) continue;
    const d = p.start.slice(0, 10);
    if (d < window.from || d > window.to) continue;
    plan.remove.push(p.id);
    plan.removed++;
  }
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
export function guessClient(title: string, contacts: Contact[], location = ''): Contact | undefined {
  const t = ` ${words(title)} `, l = ` ${words(location)} `;
  let best: { c: Contact; score: number } | undefined;
  for (const c of contacts) {
    if (c.type === 'lieu' || !c.company) continue;
    const k = companyKey(c.company);
    if (!k) continue;
    const inTitle = t.includes(` ${k} `), inLoc = !inTitle && l.includes(` ${k} `);
    if (!inTitle && !inLoc) continue;
    const score = (inTitle ? 10000 : 0) + k.length * 10 + (c.prestaRules ? 1 : 0);
    if (!best || score > best.score) best = { c, score };
  }
  return best?.c;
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

async function doSync(opts: { pastDays?: number; futureDays?: number }): Promise<AgendaSyncResult> {
  const url = serverScript('agenda.php');
  if (!url) throw new Error('La lecture de l’agenda passe par le serveur FabEvent (Paramètres → Synchronisation).');
  const today = new Date();
  const from = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (opts.pastDays ?? AGENDA_PAST_DAYS)));
  const to = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + (opts.futureDays ?? AGENDA_FUTURE_DAYS)));
  const ws = currentWorkspace();
  const local = (await getSettings()).presta?.agendaUrl?.trim();
  let r: Response;
  try {
    // adresse réglée sur cet appareil : envoyée (le réglage n'est peut-être pas encore synchronisé) ; sinon le serveur
    // prend celle des réglages synchronisés
    r = local
      ? await fetch(`${url}?ws=${encodeURIComponent(ws)}`, { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws, url: local, from, to }) })
      : await fetch(`${url}?ws=${encodeURIComponent(ws)}&from=${from}&to=${to}`, { credentials: 'include', cache: 'no-store' });
  } catch { throw new Error('Serveur injoignable (hors ligne ?).'); }
  const j = await r.json().catch(() => ({} as Record<string, unknown>)) as { ok?: boolean; events?: AgendaEvent[]; detail?: string; error?: string };
  if (!r.ok || !j.ok) {
    throw new Error(j.detail || (r.status === 401 ? 'Connecte-toi au serveur FabEvent pour lire l’agenda.'
      : r.status === 403 ? 'Seul un administrateur peut lire l’agenda.'
      : r.status === 404 && !j.error ? 'Lecture de l’agenda indisponible : déposer api/agenda.php sur le serveur.'
      : 'Agenda illisible pour l’instant.'));
  }
  const events = Array.isArray(j.events) ? j.events : [];
  const res = await db.transaction('rw', db.prestations, db.settings, async () => {
    const existing = await db.prestations.where('agendaUid').above('').toArray();
    const plan = planAgendaSync(existing, events, { from, to });
    if (plan.put.length) await db.prestations.bulkPut(plan.put);
    if (plan.remove.length) await db.prestations.bulkDelete(plan.remove);
    const s = await getSettings();
    await db.settings.put({ ...s, presta: { ...s.presta, agendaSyncedAt: nowIso() } });
    return { added: plan.added, updated: plan.updated, removed: plan.removed };
  });
  return res;
}
