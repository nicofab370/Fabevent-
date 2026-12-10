/**
 * Notifications sur l'appareil (Web Push) : cet appareil s'abonne auprès du serveur FabEvent (push.php) ;
 * le serveur lui envoie le récap des tâches du matin et les mails reçus, même FabEvent fermé.
 * iPhone / iPad : seulement si FabEvent est ajouté à l'écran d'accueil (iOS 16.4 ou plus).
 */
import { currentWorkspace } from './db';
import { serverScript } from './mailer';
import { syncEnabled } from './sync';

const api = (action: string) => serverScript('push.php') + `?action=${action}&ws=${encodeURIComponent(currentWorkspace())}`;
const post = (action: string, body: unknown) => fetch(api(action), { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export type PushState = 'indisponible' | 'iphone' | 'refuse' | 'actif' | 'inactif';

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

/** État des notifications sur cet appareil */
export async function pushState(): Promise<PushState> {
  if (!syncEnabled() || !serverScript('push.php')) return 'indisponible';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return isIos() && !standalone() ? 'iphone' : 'indisponible';
  if (Notification.permission === 'denied') return 'refuse';
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ? 'actif' : 'inactif';
}

const toBytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));

/** Active les notifications sur cet appareil (demande la permission). */
export async function enablePush(): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications refusées dans le navigateur.');
  const reg = await navigator.serviceWorker.ready;
  const k = await fetch(api('key'), { credentials: 'include', cache: 'no-store' });
  if (!k.ok) throw new Error(k.status === 401 ? 'Reconnecte-toi au serveur FabEvent.' : 'Le serveur ne propose pas les notifications (push.php à mettre à jour).');
  const { publicKey } = await k.json() as { publicKey: string };
  let sub = await reg.pushManager.getSubscription();
  // clé du serveur changée : nouvel abonnement
  if (sub && sub.options.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== publicKey) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) });
  const r = await post('subscribe', sub.toJSON());
  if (!r.ok) throw new Error('Abonnement refusé par le serveur.');
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await post('unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
  await sub.unsubscribe();
}

/** Notification d'essai sur les appareils de ce compte ; renvoie le nombre d'appareils atteints. */
export async function testPush(): Promise<number> {
  const r = await post('test', {});
  if (!r.ok) throw new Error('Essai impossible (serveur).');
  return Number((await r.json()).sent || 0);
}

/** Tâche planifiée du serveur (cron.php) : dernier passage et dernier récap envoyé pour cette base. */
export async function cronStatus(): Promise<{ cronAt: string | null; digestDay: string | null } | null> {
  if (!syncEnabled() || !serverScript('push.php')) return null;
  try { const r = await fetch(api('status'), { credentials: 'include', cache: 'no-store' }); return r.ok ? await r.json() : null; } catch { return null; }
}
