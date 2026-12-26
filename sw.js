// Change VERSION whenever any file in the app changes. The log lives in IndexedDB and is never touched here.
const VERSION = '2';
// Other sites can share this origin on GitHub Pages, so cache names include this app's own scope.
const PREFIX = `gym-checklist|${self.registration.scope}|`;
const CACHE = PREFIX + VERSION;
const EXERCISES = [
  'brace', 'cablecurl', 'chest', 'crunch', 'curl', 'decline', 'down', 'fly', 'hammer',
  'incline', 'lowrow', 'pallof', 'pulldown', 'raise', 'rope', 'shoulder', 'supported', 'wall'
];
const FILES = [
  './', 'styles.css', 'app.js', 'logic.js', 'store.js', 'program.json', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
  ...EXERCISES.map(id => `exercises/${id}.svg`)
];

self.addEventListener('install', event => {
  // All or nothing. No skipWaiting: an update takes over only after the app has been fully closed.
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(FILES.map(file => new Request(file, { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(request) || (request.mode === 'navigate' && await cache.match('./'));
    return hit || fetch(request);
  })());
});
