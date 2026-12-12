// Service worker: tiene in cache l'app per l'uso offline. I file audio stanno in IndexedDB, non qui.
const CACHE = 'scamplayer-0.10.16';
const FILES = ['./', 'index.html', 'engine.js', 'mp2.js', 'opus.js', 'prova.html', 'audiotest.html', 'style.css', 'prova.js', 'manifest.webmanifest', 'icons/icon-192-v4.png', 'icons/icon-512-v4.png', 'icons/maskable-192-v4.png', 'icons/maskable-512-v4.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
// rete prima (così gli aggiornamenti arrivano subito), cache se offline; anche i font di Google
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !(u.origin === location.origin || /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname))) return;
  e.respondWith(fetch(e.request, u.origin === location.origin ? { cache: 'no-cache' } : {}).then(r => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(CACHE).then(k => k.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
