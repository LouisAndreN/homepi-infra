// HomePi service worker (v1.74.0: the app starts without the Pi). public/ is copied verbatim by Vite: no
// build-time constant here.
//   The page (index.html): network first; a page received from the Pi is kept, so the app opens offline.
//   /assets/* (hashed by Vite, never changing): cache first, kept as they are fetched; when a new page is kept,
//   the assets it no longer references are dropped (one version of the app in the cache).
//   Icons and the manifest: network first, kept.
//   Data (/api, /influx, /prom-api, /loki-api): never here. Offline, the app answers its reads from its encrypted
//   copy (src/offline/install.js), not this worker: nothing readable is cached here.
//   A redirect to the login page (session expired) is never kept in place of the page.
const CACHE = 'homepi-shell-v3'
const DATA = ['/api/', '/prom-api/', '/loki-api/', '/influx/']

self.addEventListener('install', e => {
  // the page now if the session allows it; a failure (login redirect) must not stop the install
  e.waitUntil(caches.open(CACHE).then(c => fetch('/', { credentials: 'same-origin' }).then(r => keepPage(c, r)).catch(() => {})))
  self.skipWaiting()
})

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))))
  self.clients.claim()
})

const usable = r => r && r.ok && r.type === 'basic' && !r.redirected

// Keep the page and drop the assets it no longer references
async function keepPage(cache, res) {
  if (!usable(res) || !(res.headers.get('content-type') || '').includes('text/html')) return
  const html = await res.clone().text()
  await cache.put('/', res)
  const refs = new Set(html.match(/\/assets\/[\w.-]+/g) || [])
  // the build is one script and one stylesheet, both named in the page: anything else under /assets/ is an older build
  for (const req of await cache.keys()) {
    const p = new URL(req.url).pathname
    if (p.startsWith('/assets/') && !refs.has(p)) await cache.delete(req)
  }
}

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== self.location.origin || DATA.some(p => url.pathname.startsWith(p))) return
  // the page (any app route): network first, the kept page offline
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const c = await caches.open(CACHE)
      try { const r = await fetch(req); e.waitUntil(keepPage(c, r.clone())); return r }
      catch { return (await c.match('/')) || Response.error() }
    })())
    return
  }
  // hashed assets: cache first
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE), hit = await c.match(req)
      if (hit) return hit
      const r = await fetch(req)
      if (usable(r)) e.waitUntil(c.put(req, r.clone()))
      return r
    })())
    return
  }
  // icons, manifest, the rest of public/: network first, kept
  e.respondWith((async () => {
    const c = await caches.open(CACHE)
    try { const r = await fetch(req); if (usable(r)) e.waitUntil(c.put(req, r.clone())); return r }
    catch { return (await c.match(req)) || Response.error() }
  })())
})
