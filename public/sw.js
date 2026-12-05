const CACHE = 'mridangam-shell-__BUILD_HASH__';
const PRECACHE = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-512.png', '/apple-touch-icon.png' /* APP_ASSETS */];
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(PRECACHE))); self.skipWaiting(); });
self.addEventListener('activate', event => { event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))); self.clients.claim(); });
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(event.request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(event.request, copy));
      }
      return response;
    }).catch(() => caches.match(event.request).then(hit => hit || (event.request.mode === 'navigate' ? caches.match('/') : Response.error()))),
  );
});
self.addEventListener('push', event => {
  let kind = 'after-class';
  let customTestMessage = '';
  let step = 0;
  let total = 0;
  try {
    const parsed = event.data?.json() || {};
    kind = parsed.kind || kind;
    if (kind === 'test' && typeof parsed.message === 'string') customTestMessage = parsed.message.trim().slice(0, 160);
    if (typeof parsed.step === 'number' && parsed.step >= 1) step = parsed.step;
    if (typeof parsed.total === 'number' && parsed.total >= 1) total = parsed.total;
  } catch {}
  const stepLabel = step ? `Reminder ${step}${total ? `/${total}` : ''}: ` : '';
  const body =
    kind === 'test' ? (customTestMessage || 'This is a test notification.') :
    kind === 'fee' ? 'Review fee payments due this month.' :
    kind === 'after-class' ? `${stepLabel}Class ended. Attendance pending — tap to mark Present/Absent or No class.` :
    `${stepLabel}Class started — tap to mark attendance or No class.`;
  const tab = kind === 'fee' ? 'home' : 'attendance';
  event.waitUntil(
    self.registration.showNotification('Mridangam Studio', {
      body,
      icon: '/icon-512.png',
      badge: '/icon-512.png',
      data: { tab, url: `/?tab=${tab}` },
    }).catch(() => self.registration.showNotification('Mridangam Studio', { body })),
  );
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const tab = event.notification.data?.tab || 'attendance';
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async clients => {
      const app = clients.find(client => new URL(client.url).origin === self.location.origin);
      if (app) {
        app.postMessage({ type: 'OPEN_TAB', tab });
        return app.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
