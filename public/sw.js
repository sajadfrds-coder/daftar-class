/* سرویس‌ورکر دفتر کلاس — نصب‌شدن روی گوشی (PWA) */
const CACHE = 'daftar-kelass-v1'
const PRECACHE = [
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/logo.svg',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)

  // فقط درخواست‌های همان مبدأ و فقط GET
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return

  // آیکون/مانیفست: اول کش
  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(
      caches.match(event.request).then(
        (hit) =>
          hit ||
          fetch(event.request).then((res) => {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(event.request, copy))
            return res
          })
      )
    )
    return
  }

  // API و صفحات: همیشه شبکه (داده‌ها باید تازه باشند)
  if (url.pathname.startsWith('/api/')) return
})
