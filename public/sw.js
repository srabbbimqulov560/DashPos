// Oflayn ochilish: avval tarmoq (doim yangi versiya), bo'lmasa kesh. API so'rovlariga tegmaydi.
const CACHE = 'dashpos-v5';
const SHELL = ['/kassa', '/admin', '/css/app.css', '/css/kassa.css', '/css/admin.css', '/js/config.js', '/js/icons.js', '/js/common.js', '/js/kassa.js', '/js/admin.js', '/js/ombor.js', '/js/excel.js', '/vendor/supabase.js', '/vendor/zxing.js',
  '/vendor/onest-latin.woff2', '/vendor/onest-latin-ext.woff2', '/img/store.svg', '/img/favicon.png', '/kassa.webmanifest', '/admin.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !SHELL.includes(u.pathname)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), old = await c.match(u.pathname);
    const net = fetch(e.request).then(r => { if (r.ok) c.put(u.pathname, r.clone()); return r; });
    if (!old) return net;
    // Sekin internetda 3 soniyadan ortiq kutmaydi
    return Promise.race([net, new Promise(r => setTimeout(r, 3000, old))]).catch(() => old);
  })());
});
