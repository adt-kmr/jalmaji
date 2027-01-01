// Offline support for the Field Kit and the console: pages and assets are fetched from the network and kept as a
// fallback for when there is none. API answers are never cached here: old water verdicts must not look current.
const CACHE = 'aquora-v1';
const SHELL = ['/field', '/app', '/style.css', '/console.css', '/theme.js', '/common.js', '/i18n-fr.js', '/i18n-console-fr.js', '/field.js', '/console.js', '/lib/assess.js', '/favicon.svg', '/vendor/fonts/fraunces/index.css', '/vendor/fonts/dm-sans/index.css'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  const mine = u.origin === location.origin && e.request.method === 'GET' && (SHELL.includes(u.pathname) || u.pathname.startsWith('/vendor/fonts/'));
  if (!mine) return;
  const key = u.pathname;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); } return r; }).catch(async () => (await caches.match(key)) || Response.error()));
});
