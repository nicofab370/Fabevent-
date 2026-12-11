/*
 * FabEvent — notifications push (chargé dans le service worker généré par vite-plugin-pwa : workbox.importScripts).
 * Message envoyé par le serveur (api/_webpush.php) : JSON {title, body, url, tag}.
 * Clic sur la notification : FabEvent est mis au premier plan sur l'adresse du rappel (ex. #/prestations/<id>),
 * ou ouvert s'il ne l'est pas.
 */
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : '' }; }
  const title = d.title || 'FabEvent';
  event.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    icon: 'icon.svg',
    badge: 'icon.svg',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    data: { url: d.url || './' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || './', self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const scope = self.registration.scope;
    // une fenêtre de FabEvent déjà ouverte : on la met devant et l'appli va sur la page du rappel (message)
    for (const w of wins) {
      if (!w.url.startsWith(scope) || /\/api\/|\.php/.test(w.url)) continue; // pages du serveur : pas l'appli
      try {
        await w.focus();
        // l'appli change elle-même de page (hash) : fiable même si la fenêtre ne se laisse pas « naviguer »
        w.postMessage({ type: 'fabevent-open', url });
        return;
      } catch (e) { /* fenêtre inaccessible : on en ouvre une nouvelle */ }
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});
