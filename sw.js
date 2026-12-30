/* Keeps a copy of the page so it opens without a connection. The network is always asked first,
   so an update is never hidden. Your sets are not stored here, and Google is never intercepted. */
const CACHE = 'line-v1';
const FILES = ['./', './styles.css', './view.js', './store.js', './drawing.js', './app.js', './manifest.json', './icon.svg', './icon-192.png',
  './fonts/sofia-sans-latin-400-normal.woff2', './fonts/sofia-sans-latin-500-normal.woff2', './fonts/sofia-sans-latin-700-normal.woff2', './fonts/sofia-sans-condensed-latin-800-normal.woff2'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((names) => Promise.all(names.filter((n) => n.startsWith('line-') && n !== CACHE).map((n) => caches.delete(n))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(url.pathname, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' }).then((res) => { if (res.ok) cache.put(url.pathname, res.clone()); return res; });
    if (!saved) return fresh;
    const slow = new Promise((done) => { setTimeout(() => done(saved), 3000); });
    return Promise.race([fresh.catch(() => saved), slow]);
  })());
});
