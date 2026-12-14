/* Speaking+ service worker — minimal and production-safe.
 *
 * Purpose: satisfy PWA installability and serve the static shell reliably.
 * Hard rules:
 *  - Never intercept non-GET, cross-origin, /api/, /socket.io or /ws
 *    requests: auth, API data and realtime traffic always go straight to
 *    the network and are never cached (no sensitive data at rest).
 *  - Hashed build assets (/assets/*) are cache-first (immutable names).
 *  - Navigations and everything else are network-first, so deploys take
 *    effect immediately; the cache is only an offline fallback.
 * Bump CACHE_VERSION when this file's caching strategy changes.
 */
const CACHE_VERSION = 'speaking-plus-static-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/socket.io') ||
    url.pathname.startsWith('/ws')
  ) {
    return;
  }

  const isHashedAsset = url.pathname.startsWith('/assets/');

  if (isHashedAsset) {
    event.respondWith((async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE_VERSION);
        cache.put(request, response.clone());
      }
      return response;
    })());
    return;
  }

  // Navigations and mutable shell files (index, manifest): network-first.
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok && request.mode === 'navigate') {
        const cache = await caches.open(CACHE_VERSION);
        cache.put('/', response.clone());
      }
      return response;
    } catch (err) {
      const cached = await caches.match(request, { ignoreSearch: true });
      if (cached) return cached;
      if (request.mode === 'navigate') {
        const shell = await caches.match('/');
        if (shell) return shell;
      }
      throw err;
    }
  })());
});
