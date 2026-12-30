'use strict';
// Bei jeder Aenderung an den App-Dateien die Versionsnummer erhoehen.
const CACHE = 'finanzen-v13';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'fonts/plusjakartasans-latin.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/favicon-64.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('finanzen-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Eigene Dateien: erst das Netz (damit Updates sofort ankommen), ohne Netz der Zwischenspeicher.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // Google-Anfragen nie anfassen
  if (url.pathname.includes('/vendor/')) { // grosse, unveraenderliche Dateien: erst Zwischenspeicher
    e.respondWith(caches.match(req).then(c => c || fetch(req).then(res => { if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(x => x.put(req, copy)); } return res; })));
    return;
  }
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then(res => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(c => c || (req.mode === 'navigate' ? caches.match('index.html') : undefined)))
  );
});
