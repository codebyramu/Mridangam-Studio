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

function formatAttendanceReminder(step) {
  const variant = (Math.max(1, step) - 1) % 5;
  if (step <= 10) {
    const msgs = [
      'Please Take Your Attendance 😊',
      'Class has started! Tap to mark attendance 😄',
      "Gentle reminder to mark today's attendance 🎵",
      'Quick tap to mark Present or Absent 🙏',
      'Attendance is waiting for your tap ✨',
    ];
    return `Reminder ${step} : ${msgs[variant]}`;
  }
  if (step <= 15) {
    const msgs = [
      'Still waiting — please take your attendance 🙂',
      "Don't forget to mark attendance when free 📝",
      'Attendance is still open for this class ⏰',
      'Tap to mark Present/Absent or No class 🙂',
      'A quick moment to finish attendance 🙏',
    ];
    return `Reminder ${step} : ${msgs[variant]}`;
  }
  if (step <= 25) {
    const msgs = [
      'Still pending... please take your attendance 😔',
      'Your attendance sheet is still waiting 😟',
      "Please don't leave attendance unmarked 🥺",
      'Takes just 5 seconds to mark Present or No class 😔',
      "Still hoping you'll mark attendance soon 😟",
    ];
    return `Reminder ${step} : ${msgs[variant]}`;
  }
  if (step <= 35) {
    const msgs = [
      'Attendance is still empty... please mark it 😢',
      'Missing your attendance mark today 💔',
      "Please take a moment for your students' attendance 🥺",
      'Still waiting on you — tap Mark all present or No class 😢',
      "Don't let today's class go unrecorded 💔",
    ];
    return `Reminder ${step} : ${msgs[variant]}`;
  }
  const msgs = [
    'Still waiting after so long... please take attendance 😭',
    "Your students' attendance really needs you right now 💔",
    'One tap is all it takes — Mark all present or No class 🙏',
    "Please don't forget today's attendance 😭",
    'Waiting till you complete attendance or tap No class 🥺',
  ];
  return `Reminder ${step} : ${msgs[variant]}`;
}

self.addEventListener('push', event => {
  let kind = 'after-class';
  let customTestMessage = '';
  let step = 0;
  try {
    const parsed = event.data?.json() || {};
    kind = parsed.kind || kind;
    if (kind === 'test' && typeof parsed.message === 'string') customTestMessage = parsed.message.trim().slice(0, 160);
    if (typeof parsed.step === 'number' && parsed.step >= 1) step = parsed.step;
  } catch {}
  const body =
    kind === 'test' ? (customTestMessage || 'This is a test notification.') :
    kind === 'fee' ? 'Review fee payments due this month.' :
    formatAttendanceReminder(step || 1);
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
