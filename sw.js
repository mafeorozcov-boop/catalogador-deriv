// Guarda la app para que abra rápido. Los datos de velas siempre llegan en vivo desde Deriv.
const C = 'catalogador-deriv-v7';
const FILES = ['./', './index.html', './engine.js?7', './app.js?7', './manifest.webmanifest', './icon-192.png', './icon-512.png', './bot_sma10_stoploss.xml', './boom500.xml', './boom1000.xml', './crash500.xml', './crash1000.xml', './btc_tendencia.xml', './btc_rebote.xml', './btc_rsiext.xml', './btc_lector.xml', './btc_impulso.xml', './bot_tendencia.xml', './bot_rebote.xml', './bot_lector.xml', './bot_impulso.xml', './bot_reversion.xml', './bot_rsiext.xml', './bot_seg_tendencia.xml', './bot_seg_rebote.xml', './bot_seg_lector.xml', './bot_seg_impulso.xml', './bot_seg_reversion.xml', './bot_seg_rsiext.xml'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const cp = r.clone(); caches.open(C).then(c => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request)));
});
