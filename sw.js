// Motorsport Calendar: offline support.
// When you're online, the newest calendar is always fetched first, so updates show up straight away.
// When there's no signal (for example at a forest rally stage), the copy saved on your device is shown instead.
const PREFIX = 'motorsport-calendar-';
const CACHE = PREFIX + 'v6';   // v6: navy and lime style
const FILES = ['./', './index.html', './manifest.webmanifest', './apple-touch-icon.png', './apple-touch-icon-v2.png', './icon-192.png', './icon-512.png', './favicon-32.png', './favicon.svg', './RussoOne-Regular.ttf', './icon-maskable-512.png', './timetables.json'];

// The app's own page: the folder address itself, or index.html in it
function isAppPage(url) {
  const base = new URL(self.registration.scope).pathname;
  return url.pathname === base || url.pathname === base + 'index.html';
}
// Calendar subscription files must always come fresh from the website, never from the saved copy
function isFeed(url) { return url.pathname.includes('/calendars/') || url.pathname.endsWith('.ics'); }

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.all(FILES.map(f => cache.add(f).catch(() => {}))))  // a missing icon must not stop the rest
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  // Remove only this app's older saved copies. Other apps on the same GitHub Pages address keep theirs.
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // e.g. a Google Sheet: leave to the page
  if (isFeed(url)) return;                           // calendar feeds: straight to the website

  if (req.mode === 'navigate' || req.destination === 'document') {
    if (!isAppPage(url)) return;                     // any other page: not ours to save
    // The app page: network first, saved copy if offline.
    // The helper is told up front to stay running until saving the new copy has finished.
    let saved; const saving = new Promise(r => { saved = r; });
    event.waitUntil(saving);
    event.respondWith(
      fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
        .then(res => {
          const type = res.headers.get('content-type') || '';
          if (res.ok && type.includes('text/html')) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put('./index.html', copy)).then(saved, saved);
          } else saved();
          return res;
        })
        .catch(() => { saved(); return caches.match('./index.html').then(r => r || caches.match('./')); })
    );
    return;
  }

  // Timetables found by GitHub: newest when online, the saved copy when not (so badges work at a forest stage)
  if (url.pathname === new URL('./timetables.json', self.registration.scope).pathname) {
    let saved; const saving = new Promise(r => { saved = r; });
    event.waitUntil(saving);
    event.respondWith(
      fetch(req.url, { cache: 'no-store' })
        .then(res => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./timetables.json', copy)).then(saved, saved); }
          else saved();
          return res;
        })
        .catch(() => { saved(); return caches.match('./timetables.json').then(r => r || new Response('{"items":{}}', { headers: { 'content-type': 'application/json' } })); })
    );
    return;
  }

  // Icons and app details: saved copy first, refreshed from the network when available.
  if (!FILES.some(f => new URL(f, self.registration.scope).pathname === url.pathname)) return;
  const fresh = fetch(req).then(res => {
    if (!res.ok) return res;
    const copy = res.clone();
    return caches.open(CACHE).then(c => c.put(req, copy)).then(() => res);
  });
  event.respondWith(caches.match(req).then(saved => saved || fresh));
  event.waitUntil(fresh.catch(() => {}));   // registered straight away, so the refresh is allowed to finish
});
