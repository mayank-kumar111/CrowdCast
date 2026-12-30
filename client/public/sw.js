/* The only Cache Storage entry is the generic static offline document. */
const CACHE_PREFIX = 'venuedrishti-offline-';
const CACHE_NAME = CACHE_PREFIX + 'v1';
const OFFLINE_URL = new URL('/offline.html', self.location.origin).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const response = await fetch(OFFLINE_URL, {
      credentials: 'omit', cache: 'reload', redirect: 'error',
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')
        || !(await response.clone().text()).includes('name="venuedrishti-offline" content="static-v1"')) {
      throw new Error('Static offline document unavailable');
    }
    const cache = await caches.open(CACHE_NAME);
    await cache.put(OFFLINE_URL, response);
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) await caches.delete(key);
    }
  })());
});

// No runtime caching or background writes. Do not intercept APIs or assets.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.mode !== 'navigate'
      || url.origin !== self.location.origin || /^\/api(?:\/|$)/i.test(url.pathname)) return;
  event.respondWith((async () => {
    try {
      return await fetch(request, { cache: 'no-store' });
    } catch {
      return (await caches.open(CACHE_NAME)).match(OFFLINE_URL).then(
        (response) => response || Response.error(),
      );
    }
  })());
});
