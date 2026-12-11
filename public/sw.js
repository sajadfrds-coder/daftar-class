/* سرویس‌ورکر دفتر کلاس — نسخهٔ ۳:
   ۱) نصب روی گوشی (PWA)
   ۲) کش اسکلت برنامه و فایل‌های استاتیک → باز شدن لینک شاگرد حتی با اینترنت ضعیف
   ۳) صفحهٔ آفلاین فارسی وقتی شبکه کلاً قطع است + تلاش خودکار
   داده‌های API همیشه از شبکه می‌آیند (تازه می‌مانند).
   ★ صفحه‌های شخصی (لینک شاگرد/والد که توکن در URL دارند) هرگز کش نمی‌شوند. */
const CACHE = 'daftar-kelass-v3'
const PRECACHE = [
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/logo.svg',
]

/** پارامترهای شخصی — اگر در URL باشند، پاسخ هرگز کش نمی‌شود (توکن شاگرد/والد/OAuth) */
const TOKEN_PARAMS = ['s', 'p', 'f', 'code', 'state']
function isPersonalUrl(url) {
  for (const key of TOKEN_PARAMS) {
    if (url.searchParams.get(key)) return true
  }
  return false
}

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

/** صفحهٔ آفلاین — به‌جای خطای مرورگر، پیام فارسی + دکمهٔ تلاش مجدد.
    دکمه به همان لینک قبلی برمی‌گردد تا توکن شاگرد/والد در URL حفظ شود. */
function offlinePage(retryUrl) {
  const safeUrl = String(retryUrl || '/')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
  const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>اتصال قطع است</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: #f8fafc;
         min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
  .card { max-width: 380px; background: #fff; border: 1px solid #e2e8f0; border-radius: 20px;
          padding: 32px 28px; text-align: center; box-shadow: 0 8px 30px rgba(2,6,23,.06); }
  .icon { width: 56px; height: 56px; border-radius: 16px; background: #f59e0b; color: #fff;
          display: flex; align-items: center; justify-content: center; margin: 0 auto 16px; font-size: 26px; }
  h1 { font-size: 17px; color: #0f172a; margin-bottom: 8px; }
  p { font-size: 13.5px; color: #475569; line-height: 2; margin-bottom: 20px; }
  a.btn { display: inline-block; background: #7c3aed; color: #fff; text-decoration: none;
          padding: 12px 28px; border-radius: 12px; font-size: 14px; font-weight: 600; }
  .hint { font-size: 12px; color: #94a3b8; margin-top: 14px; margin-bottom: 0; }
</style>
</head>
<body>
  <div class="card">
    <div class="icon">📡</div>
    <h1>اینترنت وصل نیست</h1>
    <p>صفحهٔ دفتر کلاس باز نشد چون اتصال شبکه قطع است.<br>بعد از وصل شدن اینترنت، دوباره امتحان کن.</p>
    <a class="btn" href="${safeUrl}">تلاش مجدد</a>
    <p class="hint">اگر چند دقیقه بعد هم باز نشد، سرور موقتاً در دسترس نیست — کمی بعد دوباره تلاش کن.</p>
  </div>
</body>
</html>`
  return new Response(html, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/** شبکه اول با مهلت؛ اگر شبکه نتوانست جواب بدهد، از کش جواب بده.
    فقط پاسخ سالمِ صفحاتِ غیرشخصی کش می‌شود. */
function networkFirst(request, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        caches.match(request).then((hit) => resolve(hit || offlinePage(request.url)))
      }
    }, timeoutMs)

    fetch(request)
      .then((res) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (res.ok && request.method === 'GET') {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {})
        }
        resolve(res)
      })
      .catch(() => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        caches.match(request).then((hit) => resolve(hit || offlinePage(request.url)))
      })
  })
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)

  // فقط درخواست‌های همان مبدأ و فقط GET
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return

  // API: همیشه شبکه — داده‌ها باید تازه باشند (و خطا در خود برنامه مدیریت می‌شود)
  if (url.pathname.startsWith('/api/')) return

  // ★ صفحه‌های شخصی (توکن شاگرد/والد در query): فقط شبکه —
  // نه کش می‌شوند نه از کش خوانده می‌شوند؛ فقط صفحهٔ آفلاین جایگزین می‌شود.
  if (isPersonalUrl(url)) {
    event.respondWith(
      fetch(event.request).catch(() => offlinePage(event.request.url))
    )
    return
  }

  // فایل‌های استاتیک هش‌دار Next.js: کش اول (تا باز شدن لینک روی اینترنت کند سریع باشد)
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      caches.match(event.request).then(
        (hit) =>
          hit ||
          fetch(event.request).then((res) => {
            // فقط پاسخ سالم کش شود — خطا/۴۰۴ در کش جا نمی‌گیرد
            if (res.ok) {
              const copy = res.clone()
              caches.open(CACHE).then((c) => c.put(event.request, copy)).catch(() => {})
            }
            return res
          })
      )
    )
    return
  }

  // صفحات (اسکلت SPA) و بقیهٔ فایل‌ها: شبکه اول با مهلت ۴ ثانیه، سپس کش، سپس صفحهٔ آفلاین
  event.respondWith(networkFirst(event.request, 4000))
})

/* اعلان‌های مرورگر استاد (Web Push) — تحویل جدید و… */
self.addEventListener('push', (event) => {
  let data = { title: 'دفتر کلاس', body: '', url: '/' }
  try {
    if (event.data) data = { ...data, ...event.data.json() }
  } catch (e) { /* payload متنی بود */ }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      dir: 'rtl',
      lang: 'fa',
      data: { url: data.url || '/' },
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(url).catch(() => {})
          return client.focus()
        }
      }
      return self.clients.openWindow(url)
    })
  )
})
