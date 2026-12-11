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
    // une fenêtre de FabEvent déjà ouverte : on y va (navigate si possible, sinon changement du hash par message)
    for (const w of wins) {
      if (!w.url.startsWith(scope)) continue;
      try {
        await w.focus();
        if (w.url !== url && 'navigate' in w) await w.navigate(url);
        return;
      } catch (e) { /* fenêtre non contrôlée : on en ouvre une nouvelle */ }
    }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});
