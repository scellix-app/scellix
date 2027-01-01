// Réseau d'abord (prix et appli à jour), copie locale si hors ligne.
const C = 'scellix-14';
const BASE = ['./', 'style.css', 'icones/logo.svg', 'app.js', 'config.js', 'lib/zxing.min.js', 'polices/f400.woff2', 'polices/f600.woff2', 'polices/o600.woff2', 'polices/o700.woff2', 'data/catalogue.json', 'data/codes.json', 'manifest.webmanifest', 'icones/icone-192.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(C).then((c) => c.addAll(BASE)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('scellix-') && x !== C).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(C);
    try { const r = await fetch(e.request, { cache: 'no-cache' }); if (r.ok) e.waitUntil(c.put(u.pathname, r.clone())); return r; }
    catch { return (await c.match(u.pathname)) ?? (e.request.mode === 'navigate' ? await c.match('./') : null) ?? Response.error(); }
  })());
});
