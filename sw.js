/* PDF Toolbox: keeps the app available offline. */
var CACHE = 'pdf-toolbox-1.0.0';
var CORE = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'pdf-toolbox.js',
  'vendor/pdf-lib.min.js',
  'vendor/pdfjs/pdf.min.mjs',
  'vendor/pdfjs/pdf.worker.min.mjs',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'manifest.webmanifest'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(CORE); }).then(function () {
    return self.skipWaiting();
  }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// Network first, so updates arrive at once; the cache answers when offline.
// Fonts, character maps and decoders used by unusual PDFs are cached the first time they are needed.
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(fetch(e.request).then(function (response) {
    var copy = response.clone();
    if (response.ok) caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
    return response;
  }).catch(function () {
    return caches.match(e.request, { ignoreSearch: true }).then(function (r) { return r || caches.match('index.html'); });
  }));
});
