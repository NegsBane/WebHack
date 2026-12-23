/*
 * WebHack service worker: lets the game load and play with no network.
 * Generated at build time from scripts/sw-template.js; the version and the
 * list of files to keep come from the build (see vite.config.ts).
 */
const VERSION = '__VERSION__'
const CACHE = `webhack-${VERSION}`
const PRECACHE = __PRECACHE__

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(PRECACHE)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  // drop the files of older builds
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('webhack-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (req.mode === 'navigate') {
    // the page itself: the network when there is one (to pick up new builds), else the copy kept
    event.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then(cache => cache.put('./', copy))
          }
          return res
        })
        .catch(() => caches.match('./', { ignoreSearch: true, ignoreVary: true }))
    )
    return
  }
  // everything else is named by its content hash: the kept copy is always right
  // (ignoreVary: with a "Vary: Origin" server, module scripts would otherwise never match it)
  event.respondWith(
    caches.match(req, { ignoreSearch: true, ignoreVary: true }).then(hit => hit || fetch(req).then(res => {
      if (res.ok) {
        const copy = res.clone()
        caches.open(CACHE).then(cache => cache.put(req, copy))
      }
      return res
    }))
  )
})
