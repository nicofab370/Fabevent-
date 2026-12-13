import { currentWorkspace, db, getSettings } from './db';
import type { AgendaEvent } from './ics';
import { serverScript } from './mailer';
import type { Contact, PrestaDay, Prestation } from './types';
import { statusAfterEnd } from './prestations';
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
export interface AgendaSyncOptions {
  /** 'jobs' : tout événement devient un job relié au client deviné ; 'trier' (défaut ici) : à trier un par un */
  mode?: 'jobs' | 'trier';
  contacts?: Contact[];
  /** prestas déjà classées (apprentissage du client par lieu ou titre) */
  history?: Prestation[];
  /** heure de référence pour « fini ou pas » */
  at?: Date;
}

/** Job automatique : client deviné, planifié (ou à compléter s'il est fini), à confirmer. */
function autoJob(p: Prestation, opts: AgendaSyncOptions): Prestation {
  const guess = p.contactId ? undefined : guessClient(p.title, opts.contacts || [], p.location || '', opts.history || []);
  const base: Prestation = { ...p, contactId: p.contactId || guess?.id, agendaAuto: true };
  return { ...base, status: statusAfterEnd({ ...base, status: 'planifiee' }, opts.at) };
}

export function planAgendaSync(existing: Prestation[], events: AgendaEvent[], window: { from: string; to: string }, now = nowIso(), opts: AgendaSyncOptions = {}): AgendaPlan {
  const plan: AgendaPlan = { put: [], remove: [], added: 0, updated: 0, removed: 0 };
  const jobs = opts.mode === 'jobs';
  /** suit encore l'agenda : à trier, ou job automatique pas encore confirmé */
  const follows = (p: Prestation) => p.status === 'a_trier' || (!!p.agendaAuto && (p.status === 'planifiee' || p.status === 'a_completer'));
  const known = new Map<string, Prestation>();
  for (const p of existing) if (p.agendaUid && !known.has(p.agendaUid)) known.set(p.agendaUid, p);
  const seen = new Set<string>();
  for (const ev of events) {
    if (!ev.uid || seen.has(ev.uid)) continue;
    seen.add(ev.uid);
    const p = known.get(ev.uid);
    if (!p) { const n = prestaFromEvent(ev, now); plan.put.push(jobs ? autoJob(n, opts) : n); plan.added++; continue; }
    if (p.status !== 'planifiee' && !follows(p)) continue;
    // mode « tout est un job » : un événement encore à trier devient un job ; un job automatique sans client
    // est relié dès que le client devient reconnaissable (mots-clés ajoutés, nouveau contact…)
    const promote = jobs && (p.status === 'a_trier' || (!!p.agendaAuto && !p.contactId && !!guessClient(p.title, opts.contacts || [], p.location || '', opts.history || [])));
    if (!promote && (p.agendaStamp || '') === (ev.stamp || '')) continue;
    const title = ev.title || '(sans titre)', location = ev.location || undefined, end = ev.end || ev.start;
    const moved = p.start !== ev.start || p.end !== end;
    const changed = moved || p.title !== title || (p.location || undefined) !== location;
    const next: Prestation = { ...p, agendaStamp: ev.stamp, updatedAt: now };
    if (changed) {
      next.title = title; next.location = location; next.start = ev.start; next.end = end;
      if (moved) next.days = eventDays(ev, p.days);
      plan.updated++;
    }
    plan.put.push(promote ? autoJob(next, opts) : next);
  }
  for (const p of existing) {
    if (!p.agendaUid || !follows(p) || seen.has(p.agendaUid)) continue;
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
  const res = await db.transaction('rw', db.prestations, db.settings, db.contacts, async () => {
    const [all, contacts, st] = await Promise.all([db.prestations.toArray(), db.contacts.toArray(), getSettings()]);
    const existing = all.filter((p) => p.agendaUid);
    const plan = planAgendaSync(existing, events, { from, to }, nowIso(), { mode: st.presta?.agendaMode || 'jobs', contacts, history: all });
    if (plan.put.length) await db.prestations.bulkPut(plan.put);
    if (plan.remove.length) await db.prestations.bulkDelete(plan.remove);
    // seulement l'heure de lecture : jamais une fiche entière recréée à partir des valeurs par défaut
    const s = await db.settings.get('main');
    if (s) await db.settings.update('main', { presta: { ...s.presta, agendaSyncedAt: nowIso() } });
    return { added: plan.added, updated: plan.updated, removed: plan.removed };
  });
  return res;
}
