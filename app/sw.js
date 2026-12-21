// Offline support: keeps a copy of the app so it opens without internet.
const CACHE = 'pixelhush-v8';
const SHELL = [
  './',
  './index.html',
  './glass.css',
  './styles.css',
  './fx.js',
  './app.js',
  './scrub.js',
  './tags.js',
  './tools.js',
  './zip.js',
  './fonts/InterVariable-latin.woff2',
  './fonts/InterVariable-latin-ext.woff2',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './media/explainer-poster.jpg',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the HTTP cache (GitHub Pages keeps files 10 minutes), so a new version
  // never stores old copies of its files.
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first (so updates arrive), falling back to the cached copy when offline.
// The explainer video and range requests always go straight to the network; its poster image
// is cached like the rest so the page has no broken image offline.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.endsWith('.mp4')) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html'))),
  );
});
