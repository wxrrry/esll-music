const CACHE_NAME = 'esll-shell-v3.1.12-discord-connect'

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(k => k.startsWith('esll-shell-') && k !== CACHE_NAME).map(k => caches.delete(k)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET' || req.headers.has('range') || ['audio','video'].includes(req.destination)) return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return

  if (req.mode === 'navigate' || url.pathname === '/') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req)
        if (res.ok) {
          const cache = await caches.open(CACHE_NAME)
          cache.put('/', res.clone()).catch(() => {})
        }
        return res
      } catch {
        const cached = await caches.match('/')
        if (cached) return cached
        throw new Error('offline')
      }
    })())
    return
  }

  if (url.searchParams.has('v') || /\.(woff2|png)$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME)
      const hit = await cache.match(req)
      if (hit) return hit
      const res = await fetch(req)
      if (res.ok) cache.put(req, res.clone()).catch(() => {})
      return res
    })())
    return
  }

  event.respondWith(fetch(req))
})
