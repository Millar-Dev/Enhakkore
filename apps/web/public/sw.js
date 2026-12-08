/* Enhakkore service worker: browser push notifications only (no offline caching). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Enhakkore', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Enhakkore';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      // The sender's profile picture when there is one (like a messaging app), otherwise our icon.
      icon: data.icon || '/brand/refined/enhakkore-icon-192.png',
      badge: '/brand/refined/favicon-32.png',
      tag: data.tag || undefined,
      timestamp: Date.now(),
      vibrate: [200, 100, 200],
      renotify: !!data.tag,
      data: { url: data.url || '/account/notifications' },
    }),
  );
});

/* Opening a notification goes straight to its page (an invitation, a chat…), never the homepage. */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/account/notifications', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url === url && 'focus' in client) return client.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});

/*
 * The browser replaced or expired the subscription: subscribe again with the
 * same server key so pushes keep arriving. The app re-registers the new one
 * with the server the next time it is opened (PushSync); the server drops the
 * old endpoint when the push service reports it gone.
 */
self.addEventListener('pushsubscriptionchange', (event) => {
  const options = event.oldSubscription && event.oldSubscription.options;
  if (!options || !options.applicationServerKey) return;
  event.waitUntil(self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: options.applicationServerKey }).catch(() => undefined));
});
