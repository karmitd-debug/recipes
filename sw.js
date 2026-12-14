const cacheName = 'my-recipes-v3';
const files = ['./', './index.html', './style.css?v=3', './recipes.js?v=3', './manifest.webmanifest', './icon-192.png', './icon-512.png', './meat.jpg', './fish.jpg', './salads.jpg', './desserts.jpg', './soups.jpg', './baking.jpg', './vegetarian.jpg', './hero.jpg'];
const cacheable = new Set(files.map((file) => new URL(file, self.registration.scope).href));
const shareEndpoint = new URL('./share-recipe', self.registration.scope).href;

async function receiveShare(request) {
  const destination = new URL('./', self.registration.scope);
  const share = new URLSearchParams({ share: '1' });
  try {
    const fields = await request.formData();
    for (const [key, limit] of [['url', 8192], ['text', 16384], ['title', 150]]) {
      const value = fields.get(key);
      if (typeof value === 'string' && value) share.set(key, value.slice(0, limit));
    }
  } catch {
    // The app shows the same empty-share message for invalid form data.
  }
  destination.hash = share.toString();
  return Response.redirect(destination.href, 303);
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(files)));
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('my-recipes-') && key !== cacheName).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === 'POST' && url.href === shareEndpoint) {
    event.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.open(cacheName).then((cache) => cache.match('./index.html'))));
  } else if (cacheable.has(url.href)) {
    event.respondWith(caches.open(cacheName).then(async (cache) => (await cache.match(request)) || fetch(request)));
  }
});
