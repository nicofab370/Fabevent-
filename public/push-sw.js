/* FabEvent — notifications sur l'appareil (chargé par le service worker de l'application, voir vite.config.ts). */
self.addEventListener('push', (event) => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch { m = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(m.title || 'FabEvent', {
    body: m.body || '', tag: m.tag || undefined, icon: 'icon.svg', badge: 'icon.svg', data: { link: m.link || '/' },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/';
  const url = new URL(self.registration.scope).href.replace(/#.*$/, '') + '#' + link;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) if (w.url.startsWith(self.registration.scope)) { await w.focus(); try { await w.navigate(url); } catch { /* autre origine */ } return; }
    await self.clients.openWindow(url);
  })());
});
