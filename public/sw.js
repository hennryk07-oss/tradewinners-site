/* SEVEN 7 offline shell. Broker/API/trading responses are deliberately never cached. */
const CACHE_NAME = 'seven7-shell-v1';
const SHELL_URLS = ['/', '/offline.html', '/manifest.webmanifest'];
const NEVER_CACHE = ['/api/', '/telegram', '/callback', '/downloads/', '/ws'];
self.addEventListener('install', (event) => {
 event.waitUntil((async () => {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(SHELL_URLS.map(async (url) => {
   try { const response = await fetch(url, {cache:'reload'}); if (response.ok) await cache.put(url,response); } catch (_) {}
  }));
  await self.skipWaiting();
 })());
});
self.addEventListener('activate', (event) => {
 event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter((key) => key.startsWith('seven7-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key)));
  await self.clients.claim();
 })());
});
self.addEventListener('fetch', (event) => {
 const request = event.request;
 if (request.method !== 'GET') return;
 const url = new URL(request.url);
 if (url.origin !== self.location.origin || NEVER_CACHE.some((path) => url.pathname.startsWith(path))) return;
 if (request.mode === 'navigate') {
  event.respondWith((async () => {
   try {
    const response = await fetch(request);
    if (response.ok) { const cache = await caches.open(CACHE_NAME); await cache.put('/', response.clone()); }
    return response;
   } catch (_) {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match('/')) || (await cache.match('/offline.html')) || Response.error();
   }
  })());
  return;
 }
 if (/\.(js|css|woff2?|ttf|otf|svg|png|jpe?g|webp|ico)$/i.test(url.pathname)) {
  event.respondWith((async () => {
   const cache = await caches.open(CACHE_NAME);
   const cached = await cache.match(request);
   if (cached) return cached;
   try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') await cache.put(request,response.clone());
    return response;
   } catch (_) { return Response.error(); }
  })());
 }
});