import { setSession } from './auth';
import { currentWorkspace, db, switchWorkspace } from './db';
import type { Role, User } from './types';
import { serverScript } from './mailer';
import { syncEnabled } from './sync';
import { reloadApp } from './splash';

/**
 * Connexion au serveur FabEvent (api/auth.php) avec les comptes FabEvent eux-mêmes.
 * Aucune dépendance aux pages internes du site : FabEvent existe seul (ex. fabri.live/fabevent).
 *
 * Le serveur garde une session (cookie, 60 jours, prolongée à l'usage). Si elle disparaît
 * (données du site effacées, nouvel appareil, mot de passe changé), l'application le signale
 * et demande simplement de se reconnecter : les modifications restent sur l'appareil en attendant.
 */

export interface ServerStatus { ok: boolean; session: boolean; user?: User | null; users: boolean; accounts?: boolean; setup: 'open' | 'code' | null; deleted?: boolean; account?: Account | null; bases?: ServerBase[] }
/** compte connecté au serveur (un compte = un email, pour toutes ses bases) */
export interface Account { email: string; name: string; superAdmin: boolean }
const ACCOUNT = 'fab.account';
function keepAccount(a: Account | null | undefined) { try { if (a) localStorage.setItem(ACCOUNT, JSON.stringify(a)); else localStorage.removeItem(ACCOUNT); } catch { /* sans stockage */ } }
export function knownAccount(): Account | null { try { return JSON.parse(localStorage.getItem(ACCOUNT) || 'null'); } catch { return null; } }
export type AuthError = Error & { kind?: 'bad' | 'mfa' | 'mfa_bad' | 'too_many' | 'setup_code' | 'exists' | 'offline' | 'server' };

const FLAG = 'fab.login';
const authUrl = () => serverScript('auth.php');
/** Le serveur FabEvent est-il configuré pour cette base ? */
export const serverOn = () => syncEnabled() && !!authUrl();

const fail = (kind: AuthError['kind'], msg: string): AuthError => Object.assign(new Error(msg), { kind });

async function call(action: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const url = authUrl();
  if (!url) throw fail('offline', 'Pas de serveur FabEvent configuré.');
  let r: Response;
  try {
    r = await fetch(`${url}?action=${action}&ws=${encodeURIComponent(currentWorkspace())}`, {
      method: body ? 'POST' : 'GET', credentials: 'include', cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify({ ws: currentWorkspace(), ...body }) : undefined,
    });
  } catch { throw fail('offline', 'Serveur injoignable (hors ligne ?).'); }
  if ((r.headers.get('content-type') || '').includes('text/html')) throw fail('offline', 'Serveur FabEvent non atteint (api/auth.php absent ?).');
  const j = await r.json().catch(() => ({} as Record<string, unknown>));
  if (r.ok && j.ok) return j;
  const e = String(j.error || '');
  if (e === 'bad') throw fail('bad', 'Email ou mot de passe incorrect.');
  if (e === 'mfa') throw fail('mfa', 'Code MFA demandé.');
  if (e === 'mfa_bad') throw fail('mfa_bad', 'Code incorrect : vérifie l’heure de ton téléphone.');
  if (e === 'too_many') throw fail('too_many', 'Trop d’essais : réessaie dans 15 minutes.');
  if (e === 'setup_code') throw fail('setup_code', 'Code d’installation incorrect.');
  if (e === 'exists') throw fail('exists', 'Cette base a déjà un compte sur le serveur : connecte-toi avec lui.');
  if (e === 'no_account' || e === 'bad_password') throw fail('server', String(j.detail));
  throw fail('server', String(j.detail || e || `Erreur du serveur (${r.status})`));
}

/** Session du serveur encore valide pour cette base (cookie) : le compte, gardé sur l'appareil ; sinon null. */
export async function serverResume(st: ServerStatus | null): Promise<User | null> {
  return st?.session && st.user?.id ? keep(st.user) : null;
}

export async function serverStatus(): Promise<ServerStatus | null> {
  if (!serverOn()) return null;
  try {
    const st = (await call('status')) as unknown as ServerStatus;
    if (st.account !== undefined) keepAccount(st.account);
    if (st.account && Array.isArray(st.bases)) keepBases(st.bases);
    return st;
  } catch { return null; }
}

/** Garde (ou met à jour) le compte sur l'appareil, pour pouvoir se connecter aussi hors ligne. */
async function keep(u: User | undefined): Promise<User> {
  if (!u?.id) throw fail('server', 'Réponse du serveur incomplète.');
  const local = await db.users.get(u.id);
  if (!local || String(local.updatedAt || '') < String(u.updatedAt || '') || local.passHash !== u.passHash) await db.users.put(u);
  return u;
}

/**
 * Connexion au compte : toutes ses bases s'ouvrent. Renvoie le compte de la base ouverte s'il en fait partie,
 * sinon null (l'appareil passe alors sur une de ses bases, ou sur l'accueil s'il n'en a aucune).
 */
export async function serverLogin(email: string, password: string, code?: string): Promise<User | null> {
  const j = await call('login', { email, password, code: code || undefined });
  if (Array.isArray(j.bases)) keepBases(j.bases as ServerBase[]);
  keepAccount(j.account as Account | undefined);
  return j.user ? keep(j.user as User) : null;
}
/** après connexion sans compte dans la base ouverte : première base du compte, ou accueil (aucune base) */
export function goToAccountBase(): boolean {
  const b = knownBases()[0];
  if (!b) return false;
  openBase(b);
  return true;
}

/* ---------- plusieurs bases avec le même email ---------- */

/** Base ouverte dans ce navigateur (même email, même mot de passe), éventuellement gérée par quelqu'un d'autre. */
export interface ServerBase { ws: string; name: string; role: Role; userId: string; email?: string }
const BASES = 'fab.bases';
function keepBases(list: ServerBase[]) { try { localStorage.setItem(BASES, JSON.stringify(list)); } catch { /* sans stockage */ } }
/** Bases connues (dernière liste reçue du serveur) ; un sous-traitant y reçoit seulement ses jobs. */
export function knownBases(): ServerBase[] {
  try { return (JSON.parse(localStorage.getItem(BASES) || '[]') as ServerBase[]); } catch { return []; }
}
/** Liste à jour des bases ouvertes dans ce navigateur. */
export async function refreshBases(): Promise<ServerBase[]> {
  // liste reçue à la connexion ; on ne la rafraîchit (noms, bases fermées) que si l'appareil en connaît déjà une
  if (!serverOn() || !knownBases().length) return knownBases();
  try {
    const r = await fetch(`${authUrl()}?action=bases`, { credentials: 'include', cache: 'no-store' });
    const j = await r.json();
    if (r.ok && Array.isArray(j.bases)) keepBases(j.bases);
  } catch { /* hors ligne : dernière liste connue */ }
  return knownBases();
}
/** Ouvre une autre base, connecté avec son compte (sa session serveur est déjà ouverte). */
export function openBase(b: ServerBase) {
  setSession(b.userId, b.ws);
  switchWorkspace(b.ws);
}

/** Premier compte administrateur d'une base sur le serveur (code d'installation si le serveur a déjà des données). */
export async function serverSetup(user: User, code?: string): Promise<User> {
  const j = await call('setup', { user, code: code || undefined });
  if (Array.isArray(j.bases)) keepBases(j.bases as ServerBase[]);
  return keep(j.user as User);
}

/** Mot de passe oublié sans email : nouveau mot de passe avec le code d'installation (fabevent-config.php, lu par FTP). */
export async function serverRecover(email: string, code: string, password: string): Promise<number> {
  const j = await call('recover', { email, code, password });
  return Number(j.accounts || 0);
}

/** Changer le mot de passe de son compte (toutes ses bases) : l'actuel est vérifié par le serveur ; cet appareil reste connecté. */
export async function serverChangePassword(current: string, password: string): Promise<void> {
  const j = await call('password', { current, password });
  if (Array.isArray(j.bases)) keepBases(j.bases as ServerBase[]);
  keepAccount(j.account as Account | undefined);
  if (j.user) await keep(j.user as User);
}

/** Coordonnées de sa fiche technicien (compte relié à une personne de l'équipe), lues ou modifiées sur le serveur. */
export type MyPerson = Partial<Record<'name' | 'phone' | 'email' | 'city' | 'emergencyContact' | 'birthDate' | 'drivingLicense' | 'status' | 'company' | 'vatNumber' | 'iban', string>>;
export async function serverMyPerson(person?: MyPerson): Promise<{ person: MyPerson; review: boolean }> {
  const j = await call('my_person', person ? { person } : undefined);
  return { person: (j.person || {}) as MyPerson, review: !!j.review };
}

/** Ferme les sessions de son compte sur ses autres appareils ; renvoie le nombre de sessions fermées. */
export async function serverLogoutOthers(): Promise<number> {
  const j = await call('logout_others', {});
  return Number(j.closed || 0);
}

/** Se déconnecter : toutes les bases ouvertes dans ce navigateur. */
export async function serverLogout() {
  keepBases([]);
  keepAccount(null);
  if (!serverOn()) return;
  try { await call('logout', { all: true }); } catch { /* hors ligne : les sessions expireront d'elles-mêmes */ }
}

/** Affiche l'écran de connexion (reconnexion au serveur), sans rien effacer sur l'appareil. */
export function requestLogin() {
  try { sessionStorage.setItem(FLAG, '1'); } catch { /* sans stockage */ }
  reloadApp();
}
export const loginRequested = () => { try { return sessionStorage.getItem(FLAG) === '1'; } catch { return false; } };
export const clearLoginRequest = () => { try { sessionStorage.removeItem(FLAG); } catch { /* sans stockage */ } };

/* ---------- administration des bases (comptes v2) ---------- */

/** une base vue par l'administrateur du serveur : son nom, rien de son contenu ni de ses utilisateurs */
export interface AdminMember { userId: string; email: string; name: string; role: Role; active: boolean; hasAccount: boolean }
export interface AdminBase { ws: string; name: string; created: string; mine: boolean; members?: AdminMember[] }
export interface AdminAccount { email: string; name: string; hasAccount: boolean; mfa: boolean; created: string; superAdmin: boolean; bases: { ws: string; name: string; role: Role; active: boolean; userId: string }[] }
async function admin(action: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const url = authUrl();
  if (!url) throw fail('offline', 'Pas de serveur FabEvent configuré.');
  let r: Response;
  try {
    r = await fetch(`${url}?action=${action}`, { method: body ? 'POST' : 'GET', credentials: 'include', cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  } catch { throw fail('offline', 'Serveur injoignable (hors ligne ?).'); }
  const j = await r.json().catch(() => ({} as Record<string, unknown>));
  if (r.ok && j.ok) return j;
  if (j.error === 'role') throw fail('server', 'Action réservée à un administrateur.');
  throw fail('server', String(j.detail || j.error || `Erreur du serveur (${r.status})`));
}
/** toutes les bases du serveur et leurs utilisateurs (administrateur du serveur) */
export const adminBases = async () => ((await admin('admin_bases')).bases || []) as AdminBase[];
/** nouvelle base attribuée à un email (son administrateur) ; une invitation lui est envoyée */
export async function adminCreateBase(ws: string, name: string, email: string, userName: string) {
  const j = await admin('admin_create', { ws, name, email, userName });
  await inviteUser(email, String(j.ws)).catch(() => undefined);
  return j;
}
/** ajoute (ou met à jour) un utilisateur d'une base par son email ; invitation envoyée */
export async function adminAddMember(ws: string, email: string, name: string, role: Role) {
  await admin('admin_member', { ws, email, name, role });
  await inviteUser(email, ws).catch(() => undefined);
}
/** super admin : tous les comptes, leurs bases et leur rôle dans chacune */
export const adminAccounts = async () => ((await admin('admin_accounts')).accounts || []) as AdminAccount[];
/** change le rôle (pouvoirs) d'un compte dans une base, sans renvoyer d'invitation */
export const adminSetRole = (ws: string, email: string, name: string, role: Role) => admin('admin_member', { ws, email, name, role });
export const adminRemoveMember = (ws: string, userId: string) => admin('admin_member', { ws, userId, remove: true });
/** supprime définitivement la base du serveur (et de cet appareil si elle y est) */
export async function deleteBaseOnServer(ws: string, confirm: string) {
  await admin('delete_base', { ws, confirm });
  if (ws === currentWorkspace()) { if (!await baseDeletedOnServer()) reloadApp(); }
  else { const { deleteWorkspace } = await import('./db'); await deleteWorkspace(ws).catch(() => undefined); }
}
/** comptes et bases à jour (une base ajoutée apparaît sans se reconnecter) */
export async function refreshAccount(): Promise<{ account: Account | null; bases: ServerBase[] }> {
  try {
    const j = await admin('account');
    keepAccount(j.account as Account | null);
    keepBases((j.bases || []) as ServerBase[]);
    return { account: j.account as Account | null, bases: (j.bases || []) as ServerBase[] };
  } catch { return { account: knownAccount(), bases: knownBases() }; }
}
/**
 * Invitation par email (nouvel utilisateur d'une base) : lien pour créer son mot de passe s'il n'a pas encore
 * de compte, sinon simple message (la base apparaît d'elle-même à sa prochaine connexion).
 */
export async function inviteUser(email: string, ws = currentWorkspace()) {
  const url = serverScript('public.php');
  if (!url) throw new Error('Pas de serveur FabEvent.');
  const r = await fetch(url + '?action=reset_request', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, invite: ws }) });
  const j = await r.json().catch(() => ({} as Record<string, unknown>));
  if (!r.ok || !j.ok) throw new Error(j.error === 'mail_failed' ? `Email non envoyé (${String(j.detail || 'envoi indisponible')})` : 'Invitation impossible pour l\'instant.');
}
/** cette base n'existe plus sur le serveur : sa copie locale est effacée, on passe à une autre base du compte */
/** Base supprimée sur le serveur : copie locale effacée, puis une autre base du compte. false = aucune autre base (on reste sur l'écran de connexion). */
export async function baseDeletedOnServer(): Promise<boolean> {
  const ws = currentWorkspace();
  keepBases(knownBases().filter((b) => b.ws !== ws));
  const { deleteWorkspace, listWorkspaces, switchWorkspace } = await import('./db');
  // copie locale effacée (base par défaut comprise), puis on passe à une autre base du compte
  await deleteWorkspace(ws, { stay: true }).catch(() => undefined);
  const next = knownBases()[0];
  if (next) { openBase(next); return true; }
  const other = listWorkspaces().find((w) => w !== ws && w !== 'demo');
  if (other) { switchWorkspace(other); return true; }
  return false;
}
