import { currentWorkspace, db, getSettings } from './db';
import { serverScript } from './mailer';
import { syncNow } from './sync';
import type { PushSubscriptionInfo } from './types';

/*
 * Notifications sur les appareils (rappels « Mes prestations ») :
 *  - Web Push : l'appareil s'abonne avec la clé VAPID du serveur (api/push.php) ; l'abonnement est rangé dans
 *    Settings.presta.pushSubscriptions (synchronisé) ; la tâche planifiée du serveur (api/prestations-cron.php)
 *    envoie les rappels même quand FabEvent est fermé. Le service worker public/push-sw.js les affiche.
 *  - Notification locale : quand FabEvent est ouvert, checkNotifications affiche aussi une notification système
 *    (même « tag » que celle du serveur : l'une remplace l'autre, jamais deux fois la même).
 */

export interface PushInfo {
  /** clé publique VAPID (base64url) */
  key: string;
  /** abonnements refusés par leur service push (expirés) : à retirer des réglages */
  dead: string[];
  /** dernière exécution de la tâche planifiée du serveur (ISO, '' si jamais) */
  cronAt: string;
  /** dernier mail de rappel que le serveur n'a pas pu envoyer (effacé dès qu'un mail part) */
  mailError?: { at: string; to?: string; error: string };
}

let cached: { at: number; v: PushInfo } | null = null;

/** Clé VAPID et état du serveur (gardés 10 minutes). null : pas de serveur, pas connecté, ou PHP sans OpenSSL. */
export async function pushInfo(force = false): Promise<PushInfo | null> {
  const url = serverScript('push.php');
  if (!url) return null;
  if (!force && cached && Date.now() - cached.at < 600_000) return cached.v;
  try {
    const r = await fetch(`${url}?action=key&ws=${encodeURIComponent(currentWorkspace())}`, { credentials: 'include', cache: 'no-store' });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j?.key) return null;
    const me = j.mailError && typeof j.mailError === 'object' ? { at: String(j.mailError.at || ''), to: j.mailError.to ? String(j.mailError.to) : undefined, error: String(j.mailError.error || '') } : undefined;
    const v: PushInfo = { key: String(j.key), dead: Array.isArray(j.dead) ? j.dead.map(String) : [], cronAt: String(j.cronAt || ''), mailError: me };
    cached = { at: Date.now(), v };
    return v;
  } catch { return null; }
}

/**
 * Le serveur envoie-t-il lui-même les rappels de prestas (mail + push) ? Oui si sa tâche planifiée a tourné dans
 * les 90 dernières minutes (tâche toutes les 5 minutes, ou toutes les heures chez OVH). Règle anti-doublon : dans ce cas l'application n'envoie PAS les notifications « presta »
 * par mail (elle les garde dans la cloche) ; sinon elle les envoie comme les autres notifications.
 */
export async function serverRemindersActive(): Promise<boolean> {
  const i = await pushInfo();
  return !!i?.cronAt && Date.now() - Date.parse(i.cronAt) < 90 * 60_000;
}

/** Adresse complète d'un lien interne (« /prestations/x ») de l'application. */
export const appLink = (link: string) => `${location.origin}${location.pathname}#${link}`;

/** Notification système locale (si la permission est accordée) ; par le service worker quand il existe. */
export async function showLocalNotification(title: string, body: string, link: string, tag: string): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const opts: NotificationOptions = { body, tag, icon: 'icon.svg', data: { url: appLink(link) } };
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) { await reg.showNotification(title, opts); return; }
    const n = new Notification(title, opts);
    n.onclick = () => { window.focus(); location.hash = link; n.close(); };
  } catch { /* notification refusée par le navigateur : la cloche suffit */ }
}

const isIos = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** Ce navigateur peut-il recevoir des notifications push ? Sinon, la raison, en clair. */
export function pushSupport(): { ok: boolean; reason?: string } {
  if (!serverScript('push.php')) return { ok: false, reason: 'Les notifications sur le téléphone passent par le serveur FabEvent : configure d’abord la synchronisation (Paramètres → Synchronisation).' };
  if (isIos() && !standalone()) return { ok: false, reason: 'Sur iPhone / iPad (iOS 16.4 ou plus) : ouvre FabEvent dans Safari, touche Partager → « Sur l’écran d’accueil », puis ouvre FabEvent depuis son icône et reviens ici.' };
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined')
    return { ok: false, reason: isIos() ? 'Ton iPhone doit être en iOS 16.4 ou plus pour recevoir les notifications.' : 'Ce navigateur ne gère pas les notifications push (essaie Chrome, Edge, Firefox ou Safari récent).' };
  if (!window.isSecureContext) return { ok: false, reason: 'Les notifications exigent une adresse sécurisée (https://).' };
  return { ok: true };
}

const b64uToBytes = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

/** Abonnement push de CET appareil (null s'il n'est pas abonné). */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

async function saveSubs(f: (list: PushSubscriptionInfo[]) => PushSubscriptionInfo[]) {
  const cur = await db.settings.get('main');
  const list = f(cur?.presta?.pushSubscriptions || []);
  if (cur) await db.settings.update('main', { presta: { ...cur.presta, pushSubscriptions: list } });
  else await db.settings.put({ ...(await getSettings()), presta: { pushSubscriptions: list } });
}

/** Nom lisible de l'appareil (« iPhone », « Android », « Windows »…). */
export function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || isIos() ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Appareil';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} (${br})` : os;
}

/** Active les notifications sur cet appareil : permission, abonnement, enregistrement dans les réglages (synchronisés). */
export async function enablePush(): Promise<void> {
  const sup = pushSupport();
  if (!sup.ok) throw new Error(sup.reason);
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied'
    ? 'Notifications bloquées pour FabEvent : autorise-les dans les réglages du navigateur (ou du téléphone), puis réessaie.'
    : 'Permission non accordée.');
  const info = await pushInfo(true);
  if (!info) throw new Error('Serveur injoignable, connexion expirée, ou serveur sans OpenSSL : impossible d’obtenir la clé des notifications.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // abonnement créé avec une autre clé (serveur changé) : on le refait
  const key = sub?.options.applicationServerKey;
  if (sub && key && btoa(String.fromCharCode(...new Uint8Array(key))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== info.key) {
    await sub.unsubscribe(); sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(info.key) });
  const j = sub.toJSON();
  if (!j.endpoint || !j.keys?.p256dh || !j.keys?.auth) throw new Error('Abonnement incomplet renvoyé par le navigateur.');
  const rec: PushSubscriptionInfo = { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth }, device: deviceName(), createdAt: new Date().toISOString() };
  await saveSubs((l) => [...l.filter((x) => x.endpoint !== rec.endpoint), rec]);
}

/** Désactive les notifications sur cet appareil (désabonnement + retrait des réglages). */
export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => false);
  await saveSubs((l) => l.filter((x) => x.endpoint !== endpoint));
}

/** Retire des réglages un abonnement (autre appareil). */
export const removeSubscription = (endpoint: string) => saveSubs((l) => l.filter((x) => x.endpoint !== endpoint));

/** Retire des réglages les abonnements que le serveur a trouvés expirés. */
export async function cleanDeadSubscriptions(dead: string[]): Promise<void> {
  if (!dead.length) return;
  const s = await getSettings();
  const list = s.presta?.pushSubscriptions || [];
  if (list.some((x) => dead.includes(x.endpoint))) await saveSubs((l) => l.filter((x) => !dead.includes(x.endpoint)));
}

/** Envoie une notification de test à tous les appareils abonnés (par le serveur). */
export async function sendTestPush(): Promise<{ sent: number; failed: number; dead: number; total: number }> {
  const url = serverScript('push.php');
  if (!url) throw new Error('Pas de serveur FabEvent configuré.');
  // l'abonnement qui vient d'être ajouté doit être sur le serveur avant le test
  await syncNow().catch(() => undefined);
  const r = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: currentWorkspace(), action: 'test' }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 401 ? 'Connexion au serveur expirée : reconnecte-toi.' : r.status === 403 ? 'Réservé à l’administrateur.' : j.detail || 'Envoi impossible.');
  return j;
}
