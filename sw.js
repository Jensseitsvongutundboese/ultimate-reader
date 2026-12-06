// Service Worker: macht die App offline-fähig (Stale-While-Revalidate für eigene Dateien).
const CACHE = 'lesezeichen-v9'
const SHELL = ['./', 'index.html', 'css/app.css', 'css/skins.css', 'js/app.js', 'js/db.js', 'js/ui.js', 'js/library.js', 'js/discover.js', 'js/ai.js', 'js/ocr.js', 'js/rsvp.js', 'js/vocab.js',
  'js/reader.js', 'js/tts.js', 'js/sync.js', 'js/convert.js', 'js/dither.js', 'manifest.webmanifest', 'icons/icon.svg',
  'vendor/foliate/view.js', 'vendor/foliate/paginator.js', 'vendor/foliate/epub.js', 'vendor/foliate/epubcfi.js',
  'vendor/foliate/overlayer.js', 'vendor/foliate/progress.js', 'vendor/foliate/text-walker.js', 'vendor/foliate/tts.js',
  'vendor/foliate/search.js', 'vendor/foliate/fixed-layout.js', 'vendor/foliate/vendor/zip.js']

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()))
})
self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  const sameOrigin = url.origin === location.origin
  const fonts = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)
  if (!sameOrigin && !fonts) return
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(req, { ignoreSearch: sameOrigin })
    const network = fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') cache.put(req, res.clone())
      return res
    }).catch(() => cached)
    return cached || network
  }))
})
