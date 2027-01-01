/**
 * LexiPage Service Worker (v3 — Offline-Ready UI, PWA, CDN Libs & Google Fonts)
 * -----------------------------------------------------------------------------
 * - Halaman HTML (./ dan ./index.html): NETWORK-FIRST (selalu terbaru saat
 *   online, fallback instan ke cache saat offline termasuk dengan query string).
 * - Library eksternal (pdf.js, pdf.worker.js, JSZip, lamejs): CACHE-FIRST
 *   dengan fallback jaringan agar Import PDF/EPUB/MP3 tetap jalan saat offline.
 * - Google Fonts (fonts.googleapis.com & fonts.gstatic.com): CACHE-FIRST untuk
 *   file font (.woff2) & STALE-WHILE-REVALIDATE untuk CSS font agar font
 *   reading tetap tampil konsisten saat offline.
 *
 * Aman untuk data: Service Worker ini HANYA mengelola Cache Storage,
 * TIDAK menyentuh IndexedDB ataupun localStorage.
 */

const CACHE_NAME = 'lexipage-ui-v3';
const EXT_CACHE_NAME = 'lexipage-ext-v1';

// File inti lokal yang langsung disimpan saat instalasi
const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon-180.png'
];

// Library CDN & Google Fonts (best-effort precache agar siap offline sejak awal)
const PRECACHE_EXT_URLS = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/lamejs/1.2.1/lame.min.js',
  'https://fonts.googleapis.com/css2?family=Crimson+Pro:ital,wght@0,400;0,600;1,400&family=Inter:wght@400;500;600;700&family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&family=Literata:ital,opsz,wght@0,7..72,400;0,7..72,600;1,7..72,400&family=Lora:ital,wght@0,400;0,600;1,400&family=Merriweather:ital,wght@0,400;0,700;1,400&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,600;1,6..72,400&family=Playfair+Display:ital,wght@0,400;0,600;1,400&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400&family=Spectral:ital,wght@0,400;0,600;1,400&display=swap'
];

const CACHEABLE_EXT_HOSTS = new Set([
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
]);

function isCacheableResponse(res) {
  return res && (res.ok || res.type === 'opaque');
}

// Install: simpan aset inti lokal + best-effort CDN libs & Google Fonts CSS
self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(CACHE_NAME).then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) =>
            cache.add(new Request(url, { cache: 'reload' })).catch(() => null)
          )
        )
      ),
      caches.open(EXT_CACHE_NAME).then((cache) =>
        Promise.allSettled(
          PRECACHE_EXT_URLS.map((url) =>
            fetch(url, { mode: 'cors' })
              .then((res) => {
                if (isCacheableResponse(res)) return cache.put(url, res);
              })
              .catch(() =>
                fetch(url, { mode: 'no-cors' })
                  .then((res) => {
                    if (isCacheableResponse(res)) return cache.put(url, res);
                  })
                  .catch(() => null)
              )
          )
        )
      )
    ]).then(() => self.skipWaiting())
  );
});

// Activate: bersihkan cache versi lama & langsung ambil alih tab aktif
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('lexipage-ui-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// Fetch handler
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // A) Eksternal yang diizinkan: Google Fonts & Library CDN (pdf.js, JSZip, lamejs)
  if (url.origin !== self.location.origin) {
    if (!CACHEABLE_EXT_HOSTS.has(url.hostname)) return;

    // 1) File font biner (fonts.gstatic.com) & script CDN: CACHE-FIRST
    const isImmutableFont = url.hostname === 'fonts.gstatic.com';
    const isCdnLib =
      url.hostname === 'cdnjs.cloudflare.com' ||
      url.hostname === 'cdn.jsdelivr.net' ||
      url.hostname === 'unpkg.com';

    if (isImmutableFont || isCdnLib) {
      event.respondWith(
        caches.open(EXT_CACHE_NAME).then((cache) =>
          cache.match(req).then((cached) => {
            if (cached) return cached;
            return fetch(req)
              .then((networkRes) => {
                if (isCacheableResponse(networkRes)) {
                  cache.put(req, networkRes.clone());
                }
                return networkRes;
              })
              .catch(() => cached || Response.error());
          })
        )
      );
      return;
    }

    // 2) Stylesheet Google Fonts (fonts.googleapis.com): STALE-WHILE-REVALIDATE
    event.respondWith(
      caches.open(EXT_CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          const fetchPromise = fetch(req)
            .then((networkRes) => {
              if (isCacheableResponse(networkRes)) {
                cache.put(req, networkRes.clone());
              }
              return networkRes;
            })
            .catch(() => cached);
          return cached || fetchPromise;
        })
      )
    );
    return;
  }

  // B) Origin lokal — Navigasi HTML: NETWORK-FIRST
  const isHtmlNav =
    req.mode === 'navigate' ||
    (req.headers.get('accept') || '').includes('text/html') ||
    url.pathname.endsWith('.html') ||
    url.pathname === '/' ||
    url.pathname.endsWith('/');

  if (isHtmlNav) {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const copyForIndex = networkRes.clone();
            const copyForRoot = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put('./index.html', copyForIndex);
              cache.put('./', copyForRoot);
            });
          }
          return networkRes;
        })
        .catch(() =>
          caches.match(req, { ignoreSearch: true })
            .then((cached) => cached || caches.match('./index.html', { ignoreSearch: true }))
            .then((cached) => cached || caches.match('./', { ignoreSearch: true }))
        )
    );
    return;
  }

  // C) Aset statis lokal (manifest, ikon, dsb.): STALE-WHILE-REVALIDATE
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const fetchPromise = fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return networkRes;
        })
        .catch(() => cached);

      return cached || fetchPromise;
    })
  );
});

// Pesan dari halaman HTML (mis. tombol "Muat Ulang Versi Terbaru" di Settings).
self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  if (data.type === 'CLEAR_UI_CACHE') {
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('lexipage-ui-'))
            .map((key) => caches.delete(key))
        )
      ).then(() => {
        if (event.source && event.source.postMessage) {
          event.source.postMessage({ type: 'UI_CACHE_CLEARED' });
        }
      })
    );
  }
});