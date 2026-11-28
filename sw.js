// Motorsport Calendar: offline support.
// When you're online, the newest calendar is always fetched first, so updates show up straight away.
// When there's no signal (for example at a forest rally stage), the copy saved on your device is shown instead.
const CACHE = 'motorsport-calendar-v1';
const FILES = ['./', './index.html', './manifest.webmanifest', './apple-touch-icon.png', './icon-192.png', './icon-512.png', './favicon-32.png'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.all(FILES.map(f => cache.add(f).catch(() => {}))))  // a missing icon must not stop the rest
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;  // e.g. a Google Sheet: leave to the page

  if (req.mode === 'navigate' || req.destination === 'document') {
    // The page itself: network first, saved copy if offline.
    event.respondWith(
      fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
        .then(res => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); }
          return res;
        })
        .catch(() => caches.match('./index.html').then(r => r || caches.match('./')))
    );
    return;
  }

  // Icons and app details: saved copy first, refreshed from the network when available.
  event.respondWith(
    caches.match(req).then(saved => {
      const fresh = fetch(req).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      }).catch(() => saved);
      return saved || fresh;
    })
  );
});
