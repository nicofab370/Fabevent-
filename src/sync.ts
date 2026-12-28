import { currentWorkspace, db, TABLES } from './db';
import { ensureUnitNumbers } from './unitNumbers';
import { ensureSerialCodes } from './autoCodes';
import { reloadApp } from './splash';
import { merge3 } from './settingsMerge';

/*
 * Synchronisation automatique entre appareils, hors ligne d'abord :
 * - chaque modification locale est notée (table + id) dans une file d'attente gardée sur l'appareil ;
 * - toutes les 20 s, au retour du réseau et 2 s après une modification, la file est envoyée au serveur
 *   (sync.php sur l'hébergement), puis les changements des autres appareils sont récupérés ;
 * - en cas de conflit sur un même enregistrement, la modification la plus récente l'emporte ;
 * - sans réseau, l'application fonctionne normalement : tout part au retour de la connexion.
 * La base de démonstration n'est jamais synchronisée.
 */

/** Tables synchronisées : tout, sauf le registre (recréé sur chaque appareil). */
const SYNCED = TABLES.filter((t) => t !== 'log');

const ws = () => currentWorkspace();
const K = {
  /** URL de synchro PROPRE à la base ouverte (une autre société peut viser un autre serveur/login). */
  url: () => `fab.sync.url.${ws()}`,
  urlGlobal: () => `fab.sync.url`,
  pending: () => `fab.sync.pending.${ws()}`,
  seq: () => `fab.sync.seq.${ws()}`,
  last: () => `fab.sync.last.${ws()}`,
  /** génération de la base sur le serveur (date de sa création) : change si la base est supprimée puis recréée */
  gen: () => `fab.sync.gen.${ws()}`,
  /** paramètres tels que le serveur les connaît (dernière version commune) : base de la fusion champ par champ */
  settingsBase: () => `fab.sync.settingsBase.${ws()}`,
};
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* sans stockage */ } };

export function syncUrl(): string {
  // propre à la base d'abord, puis l'ancienne clé globale (migration), puis déduction automatique
  const v = get(K.url()) ?? get(K.urlGlobal());
  if (v !== null) return v;
  // FabEvent servi depuis l'hébergement : le serveur de synchro est à côté
  return location.protocol.startsWith('http') && !/github\.io$|localhost$|127\.0\.0\.1$/.test(location.hostname) ? new URL('api/sync.php', location.href).href : '';
}
export function setSyncUrl(url: string) { set(K.url(), url.trim()); schedule(0); }
/** Fixe l'URL de synchro d'une base précise (sans l'ouvrir). */
export function setSyncUrlFor(workspace: string, url: string) { set(`fab.sync.url.${workspace}`, url.trim()); }
export const syncEnabled = () => !!syncUrl() && ws() !== 'demo';

/* ---------- file d'attente des modifications locales ---------- */

type Pending = Record<string, number>; // « table|id » → version locale
let pending: Pending | null = null;
let version = 0;
const loadPending = (): Pending => (pending ??= JSON.parse(get(K.pending()) || '{}'));
const savePending = () => set(K.pending(), JSON.stringify(pending || {}));
const pendingCount = () => Object.keys(loadPending()).length;

function note(table: string, id: string) {
  if (!syncEnabled()) return;
  loadPending()[`${table}|${id}`] = ++version;
  savePending();
  schedule(2000);
}

/** Transaction d'application des changements reçus : marquée pour ne pas être renvoyée. */
const isRemote = (tx: unknown) => !!(tx as { __remote?: boolean } | undefined)?.__remote;

for (const t of SYNCED) {
  const table = db.table(t);
  table.hook('creating', (key, obj, tx) => { if (!isRemote(tx)) note(t, String(key ?? (obj as { id?: string }).id)); });
  table.hook('updating', (_m, key, _o, tx) => { if (!isRemote(tx)) note(t, String(key)); });
  table.hook('deleting', (key, _o, tx) => { if (!isRemote(tx)) note(t, String(key)); });
}

/* ---------- état visible ---------- */

export type SyncState = { status: 'off' | 'idle' | 'busy' | 'offline' | 'auth' | 'error'; message?: string; last?: string; pending: number };
let state: SyncState = { status: 'off', pending: 0 };
const listeners = new Set<(s: SyncState) => void>();
function emit(s: Partial<SyncState>) {
  state = { ...state, ...s, pending: pendingCount(), last: get(K.last()) || undefined };
  listeners.forEach((l) => l(state));
}
export function onSync(l: (s: SyncState) => void) { listeners.add(l); l(state); return () => { listeners.delete(l); }; }

/* ---------- échanges avec le serveur ---------- */

async function call(action: string, body?: unknown, params: Record<string, string> = {}) {
  const u = new URL(syncUrl(), location.href);
  u.searchParams.set('action', action);
  u.searchParams.set('ws', ws());
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u.href, {
    method: body ? 'POST' : 'GET', credentials: 'include', cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) throw Object.assign(new Error('Connexion requise'), { auth: true });
  // base supprimée du serveur : la copie de cet appareil est effacée (rien n'est renvoyé au serveur)
  if (r.status === 410) {
    // une seule fois : plus aucune synchronisation de cette base ; rechargement (écran de connexion / accueil du
    // compte) seulement si l'application était ouverte, jamais en boucle
    if (!gone) {
      gone = true;
      const onLogin = !!document.querySelector('.login-bg, .boot');
      void import('./serverAuth').then((m) => m.baseDeletedOnServer().then((moved) => { if (!moved && !onLogin) reloadApp(); }));
    }
    throw Object.assign(new Error('Cette base a été supprimée du serveur.'), { gone: true });
  }
  if (r.status === 403) throw new Error('action réservée au personnel (administrateur, entrepôt)');
  // envoi refusé : cette copie appartient à une ancienne base du même nom
  if (r.status === 409) { const j = await r.json().catch(() => ({})); if (j.error === 'gen') throw Object.assign(new Error('Base recréée sur le serveur'), { gen: String(j.gen || '') }); }
  // le serveur renvoie la page de l'app (réécriture SPA) : l'API n'est pas au bon endroit
  if ((r.headers.get('content-type') || '').includes('text/html'))
    throw Object.assign(new Error('API non atteinte (la page de l’application est renvoyée) : déposer le dossier api/ à côté de l’application (ex. /fabevent/api/) — voir docs/deploiement-fabri.md'), { api: true });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
  return j;
}

/** Les fichiers joints (Blob) voyagent en texte (data URL). */
async function encode(table: string, rec: Record<string, unknown>) {
  if (table === 'files' && rec.blob instanceof Blob) {
    const dataUrl = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = rej; fr.readAsDataURL(rec.blob as Blob); });
    return { ...rec, blob: { dataUrl } };
  }
  return rec;
}
function decode(table: string, rec: Record<string, unknown>) {
  const b = rec.blob as { dataUrl?: string } | undefined;
  if (table === 'files' && b?.dataUrl) {
    const [head, data] = b.dataUrl.split(',');
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { ...rec, blob: new Blob([bytes], { type: head.match(/data:([^;]+)/)?.[1] || '' }) };
  }
  return rec;
}
const stamp = (rec?: Record<string, unknown>) => String(rec?.updatedAt || rec?.at || '');

const SETTINGS_KEY = 'settings|main';
const loadBase = () => { try { return JSON.parse(get(K.settingsBase()) || 'null') ?? undefined; } catch { return undefined; } };
const saveBase = (rec: unknown) => set(K.settingsBase(), JSON.stringify(rec ?? null));

/**
 * `withSettings` faux : les paramètres attendent la réception (fusionnés avec la version du serveur dans pull),
 * pour qu'une vieille copie de cet appareil n'écrase pas ce qui a été réglé ailleurs.
 */
async function push(withSettings = true) {
  const p = loadPending();
  const keys = Object.keys(p).filter((k) => withSettings || k !== SETTINGS_KEY).slice(0, 200);
  if (!keys.length) return 0;
  const sent: Pending = {};
  const changes = [];
  for (const k of keys) {
    const [table, id] = k.split('|');
    sent[k] = p[k];
    const rec = await db.table(table).get(id);
    changes.push(rec ? { t: table, id, d: await encode(table, rec), u: stamp(rec) || new Date().toISOString() } : { t: table, id, d: null, u: new Date().toISOString() });
  }
  const gen = get(K.gen());
  await call('push', { ws: ws(), changes, ...(gen !== null ? { gen } : {}) });
  const st = changes.find((c) => c.t === 'settings' && c.id === 'main');
  if (st) saveBase(st.d);
  // on retire de la file ce qui est parti (sauf si c'est été modifié entre-temps)
  const now = loadPending();
  for (const [k, v] of Object.entries(sent)) if (now[k] === v) delete now[k];
  savePending();
  return keys.length;
}

/**
 * Base supprimée puis recréée sur le serveur sous le même identifiant : la copie de cet appareil (données, file
 * d'attente, position de synchro) appartient à l'ancienne base. Elle est effacée, puis la nouvelle base est chargée.
 * Copie plus ancienne que la base : dernière synchro avant sa création, ou génération retenue différente.
 */
async function checkGeneration(): Promise<boolean> {
  let gen = '';
  try { gen = String((await call('gen')).gen || ''); } catch (e) { if ((e as Error).message.startsWith('unknown_action')) return false; throw e; }
  if (!gen) return false; // base sans date de création (ancienne) : rien à comparer
  const known = get(K.gen());
  const last = get(K.last());
  const stale = known !== null ? known !== gen : !!last && Date.parse(last) < Date.parse(gen);
  if (!stale) { set(K.gen(), gen); return false; }
  await db.transaction('rw', SYNCED.map((t) => db.table(t)), async (tx) => {
    (tx as unknown as { __remote: boolean }).__remote = true;
    for (const t of SYNCED) await db.table(t).clear();
  });
  pending = {}; savePending();
  try { localStorage.removeItem(K.seq()); localStorage.removeItem(K.last()); localStorage.removeItem(K.settingsBase()); } catch { /* sans stockage */ }
  set(K.gen(), gen);
  return true;
}

const DONE = ['completee', 'facturee'];
const EARLY = ['a_trier', 'planifiee', 'a_completer'];
/** version reçue qui ferait revenir en arrière une presta remplie */
export const stillDone = (local: { status?: string }, remote: { status?: string }) => DONE.includes(local.status || '') && EARLY.includes(remote.status || '');

async function pull() {
  let more = true;
  let n = 0;
  const keepLocal: string[] = [];
  while (more) {
    const since = get(K.seq()) || '0';
    const j = await call('pull', undefined, { ws: ws(), since });
    const changes: { t: string; id: string; d: Record<string, unknown> | null; u: string }[] = j.changes || [];
    // sous-traitant : le serveur envoie toute sa vue (ses jobs, nettoyés) ; elle remplace la copie de l'appareil
    if (j.snapshot) {
      await db.transaction('rw', SYNCED.map((t) => db.table(t)), async (tx) => {
        (tx as unknown as { __remote: boolean }).__remote = true;
        for (const t of SYNCED) {
          await db.table(t).clear();
          const rows = changes.filter((c) => c.t === t && c.d).map((c) => decode(t, c.d!));
          if (rows.length) await db.table(t).bulkPut(rows);
        }
      });
      pending = {}; savePending();
      n += changes.length || 1;
    } else if (changes.length) {
      const p = loadPending();
      const tables = Array.from(new Set(changes.map((c) => c.t))).filter((t) => (SYNCED as readonly string[]).includes(t));
      await db.transaction('rw', tables.map((t) => db.table(t)), async (tx) => {
        (tx as unknown as { __remote: boolean }).__remote = true;
        for (const c of changes) {
          if (!tables.includes(c.t)) continue;
          const local = await db.table(c.t).get(c.id);
          // paramètres modifiés ici et ailleurs : fusion champ par champ (le résultat repart vers le serveur)
          if (c.t === 'settings' && c.d) {
            const remote = decode(c.t, c.d);
            if (p[`${c.t}|${c.id}`] && local) await db.table(c.t).put(merge3(loadBase(), local, remote));
            else await db.table(c.t).put(remote);
            saveBase(remote);
            n++;
            continue;
          }
          // presta remplie (validée ou facturée) ici, version « pas encore remplie » reçue (copie en retard) : la mienne est
          // gardée et renvoyée — une presta validée ne redevient jamais « à compléter » toute seule
          if (c.t === 'prestations' && c.d && local && stillDone(local as { status?: string }, c.d as { status?: string })) {
            await db.table(c.t).put({ ...local, updatedAt: new Date().toISOString() });
            keepLocal.push(c.id);
            continue;
          }
          // modification locale plus récente, pas encore envoyée : elle l'emporte
          if (p[`${c.t}|${c.id}`] && local && stamp(local) > c.u) continue;
          if (c.d) await db.table(c.t).put(decode(c.t, c.d));
          else if (local) await db.table(c.t).delete(c.id);
          n++;
        }
      });
    }
    set(K.seq(), String(j.seq ?? since));
    more = !!j.more;
  }
  for (const id of keepLocal) note('prestations', id);
  return n;
}

let running = false;
let timer = 0;
/** Lance une synchronisation (dans `ms` millisecondes). */
export function schedule(ms = 0) {
  clearTimeout(timer);
  timer = window.setTimeout(() => { syncNow().catch(() => {}); }, ms);
}

/** base supprimée du serveur (réponse 410) : plus aucune synchronisation dans cette page */
let gone = false;

export async function syncNow(): Promise<SyncState> {
  if (!syncEnabled() || gone) { emit({ status: 'off', message: undefined }); return state; }
  if (!navigator.onLine) { emit({ status: 'offline' }); return state; }
  if (running) return state;
  running = true;
  emit({ status: 'busy' });
  try {
    // copie d'une ancienne base du même nom : effacée avant tout envoi
    const recreated = await checkGeneration();
    // première synchro avec la fusion des paramètres : la copie actuelle (rien en attente) sert de version commune
    if (get(K.settingsBase()) === null && !loadPending()[SETTINGS_KEY]) saveBase(await db.settings.get('main'));
    while (await push(false)) { /* par lots de 200 */ }
    // unités reçues sans numéro #x (appareil pas encore à jour) : numérotées ici
    if (await pull()) { await ensureUnitNumbers().catch(() => 0); await ensureSerialCodes().catch(() => 0); }
    while (await push()) { /* paramètres (fusionnés) et ce qui a changé pendant la réception */ }
    set(K.last(), new Date().toISOString());
    emit({ status: 'idle', message: recreated ? 'Cette base a été recréée sur le serveur : l’ancienne copie de cet appareil a été remplacée par la nouvelle base.' : undefined });
    if (recreated) setTimeout(reloadApp, 1500);
  } catch (e) {
    const err = e as Error & { auth?: boolean; gen?: string };
    // envoi refusé (base recréée entre-temps) : on recommence, la vérification efface l'ancienne copie
    if (err.gen !== undefined) { running = false; try { localStorage.removeItem(K.gen()); } catch { /* */ } set(K.last(), '1970-01-01T00:00:00.000Z'); return syncNow(); }
    emit(err.auth ? { status: 'auth', message: 'Connexion au serveur FabEvent expirée sur cet appareil : reconnecte-toi (tes modifications restent ici en attendant).' } : { status: navigator.onLine ? 'error' : 'offline', message: err.message });
  } finally {
    running = false;
  }
  return state;
}

/** Première mise en route sur un appareil qui a déjà des données : tout est envoyé une fois. */
export async function pushEverything() {
  for (const t of SYNCED) for (const id of await db.table(t).toCollection().primaryKeys()) loadPending()[`${t}|${String(id)}`] = ++version;
  savePending();
  return syncNow();
}

/**
 * Numéro suivant demandé au serveur (factures sans doublon entre appareils).
 * Renvoie null hors ligne ou sans synchro : la numérotation locale prend alors le relais.
 */
export async function serverNumber(key: string, localNext: number): Promise<number | null> {
  if (!syncEnabled() || !navigator.onLine) return null;
  try {
    const j = await call('next', { ws: ws(), key, min: localNext });
    return typeof j.n === 'number' ? j.n : null;
  } catch { return null; }
}

/** Recale le compteur du serveur (changement de numéro d'une facture : la numérotation reprend après). */
export async function serverSetCounter(key: string, n: number): Promise<boolean> {
  if (!syncEnabled() || !navigator.onLine) return false;
  try { return !!(await call('setcounter', { ws: ws(), key, n })).ok; } catch { return false; }
}

export function startSync() {
  if (!syncEnabled()) { emit({ status: 'off' }); return; }
  window.addEventListener('online', () => schedule(500));
  window.addEventListener('offline', () => emit({ status: 'offline' }));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedule(300); });
  setInterval(() => schedule(0), 20000);
  schedule(300);
}

/* ---------- historique des versions (serveur) : rien n'est jamais perdu ---------- */

export interface RecordVersion<T> {
  vid: number;
  /** remplacée (ou refusée) le… */
  at: string;
  /** date de modification de cette version */
  u: string;
  who?: string;
  /** 'avant' : version remplacée ou supprimée ; 'refusee' : envoyée par un appareil, pas appliquée (plus ancienne) */
  kind: 'avant' | 'refusee';
  data: T;
}

/** Versions précédentes d'un enregistrement, gardées par le serveur (la plus récente d'abord). */
export async function recordVersions<T>(table: string, id: string): Promise<{ current: { data: T | null; u: string } | null; versions: RecordVersion<T>[] }> {
  if (!syncEnabled()) throw new Error('L’historique des versions est gardé par le serveur FabEvent : active la synchronisation.');
  return call('versions', undefined, { t: table, id });
}

/** Enregistrements supprimés d'une table, avec leur dernière version (récupérables). */
export async function deletedRecords<T>(table: string): Promise<{ id: string; deletedAt: string; who?: string; data: T }[]> {
  if (!syncEnabled()) throw new Error('Les éléments supprimés sont gardés par le serveur FabEvent : active la synchronisation.');
  return (await call('deleted', undefined, { t: table })).deleted || [];
}

/**
 * Changement AUTOMATIQUE (pas une action de l'utilisateur) : écrit sur cet appareil seulement, jamais envoyé au
 * serveur. Seul ce que j'enregistre moi-même (bouton Enregistrer, Ignorer, Supprimer, facture…) part au serveur :
 * une copie en retard ne peut donc rien écraser par elle-même. Chaque appareil refait ces changements de son côté
 * (statut après la fin du job, lecture de l'agenda), et la version du serveur les remplace dès qu'elle arrive.
 */
export function localOnly<T>(tables: string[], fn: () => Promise<T>): Promise<T> {
  return db.transaction('rw', tables.map((t) => db.table(t)), async (tx) => {
    (tx as unknown as { __remote: boolean }).__remote = true;
    return fn();
  });
}
