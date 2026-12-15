const CACHE_NAME = 'jadwal-shell-v1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

// Firebase Cloud Messaging background handler.
importScripts(
  'https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js'
);
firebase.initializeApp({
  apiKey: "AIzaSyBmcwkUOX35GiRDkqY7JnaRUUVcZFL09hs",
  authDomain: "jadwal-zamwell.firebaseapp.com",
  projectId: "jadwal-zamwell",
  storageBucket: "jadwal-zamwell.firebasestorage.app",
  messagingSenderId: "512417670804",
  appId: "1:512417670804:web:aefbba2c2e92dd58c4f681"
});
const messaging = firebase.messaging();
messaging.onBackgroundMessage(payload => {
  const notification = payload.notification || {};
  const data = payload.data || {};
  self.registration.showNotification(notification.title || data.title || 'Pengingat Jadwal', {
    body: notification.body || data.body || 'Ada agenda yang perlu kamu perhatikan.',
    tag: data.tag || 'jadwal-reminder',
    data: { url: data.url || '/Jadwal/' }
  });
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/Jadwal/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(target);
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
