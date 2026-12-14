const prefix = 'luoty-art-';
const cacheName = prefix + '__REVISION__';
const assets = new URL('./assets/', self.registration.scope).href;

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(assets) || !/^[\w-]+\.(webp|png)$/.test(request.url.slice(assets.length))) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName).catch(() => null);
    if (!cache) return fetch(request);
    if (request.cache !== 'reload' && request.cache !== 'no-store') {
      const hit = await cache.match(request).catch(() => null);
      if (hit) return hit;
    }
    const response = await fetch(request);
    if (response.status === 200 && request.cache !== 'no-store' && response.headers.get('Content-Type')?.startsWith('image/')) {
      event.waitUntil(cache.put(request, response.clone()).catch(() => {}));
    }
    return response;
  })());
});
