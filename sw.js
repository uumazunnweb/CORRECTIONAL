/* Custodial Centre MS Service Worker — enables "Install App" and an offline notice.
   Privacy: pages and uploaded files (inmate photos, case documents) are NEVER cached. */
const CACHE_NAME = 'custodial-ms-v1';
const CORE_ASSETS = ['/logo.png', '/icon-192.png', '/icon-512.png', '/manifest.json', '/offline.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n)))));
  self.clients.claim();
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.pathname.startsWith('/uploads/')) return;                      // never cache private files
  if (CORE_ASSETS.includes(url.pathname)) {                              // cache-first for the app icons only
    event.respondWith(caches.match(req).then((cached) => cached || fetch(req)));
    return;
  }
  if (req.mode === 'navigate') {                                         // pages: network only, offline notice on failure
    event.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
  }
});
