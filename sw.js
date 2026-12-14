const CACHE_NAME = 'gangaya-finance-pwa-v56';
const APP_SHELL = [
  '/',
  '/index.html',
  '/assets/theme-boot.js?v=56',
  '/assets/qrcode.min.js?v=56',
  '/assets/rum.js?v=56',
  '/assets/ai-assistant.js?v=56',
  '/assets/pn-studio.js?v=56',
  '/assets/fonts/plus-jakarta-sans.woff2',
  '/assets/fonts/bebas-neue-400.woff2',
  '/assets/fonts/noto-sans-telugu-400.woff2',
  '/assets/app.css?v=56',
  '/assets/app.js?v=56',
  '/manifest.json',
  '/icon-192.avif',
  '/icon-192.webp?v=nf6',
  '/icon-512.webp?v=nf6',
  '/icon-192.png?v=nf5',
  '/icon-512.png?v=nf5',
  '/favicon.svg?v=nf5'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  if (url.origin !== self.location.origin) return;
  // Never cache sensitive financial API responses, Firebase Auth handler paths, or Android APK binaries
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__/') || url.pathname.endsWith('.apk')) return;

  const isImmutableMedia = /\.(webp|avif|png|svg|ico|woff2)$/i.test(url.pathname);
  if (isImmutableMedia) {
    // Cache-first + stale-while-revalidate for fonts, WebP/AVIF/SVG/PNG icons
    event.respondWith(
      caches.match(req).then((cached) => {
        const netFetch = fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy).catch(() => {}));
          }
          return res;
        }).catch(() => cached);
        return cached || netFetch;
      })
    );
    return;
  }

  const isCodeAsset = url.pathname.startsWith('/assets/') || /\.(css|js)$/i.test(url.pathname);
  if (isCodeAsset) {
    // Network-first (fast CDN edge HIT) with Cache Storage fallback so UI updates never get stuck stale
    event.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy).catch(() => {}));
        }
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && (req.mode === 'navigate' || APP_SHELL.includes(url.pathname))) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy).catch(() => {}));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('/') : undefined))
      )
  );
});
