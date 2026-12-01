import { NextResponse, type NextRequest } from 'next/server'
import { DEFAULT_PUBLIC_BASE_URL } from '@/lib/public-url'

/**
 * هدایت استاد به «نسخهٔ اصلی» برنامه.
 *
 * مشکل: آدرس دیپلوی علی‌بابا (…fcapp.run) فقط از داخل پنل پلتفرم باز می‌شود و روی
 * اینترنت عمومی (از جمله ایران) هیچ‌وقت باز نمی‌شود. استاد گاهی از همان آدرس داخلی
 * برنامه را باز می‌کند و آن نسخه داده‌های جدید (تحویل شاگردها) را ندارد؛ نتیجه‌اش
 * «چیزی تو داشبورد نمیاد» بود.
 *
 * راه‌حل: اگر برنامه از آدرس داخلی/دیپلای برای «مرورگر» باز شود، همان اول به آدرس
 * عمومی (که برای شاگرد هم کار می‌کند) منتقل می‌شود. API و هیلث‌چک‌ها دست نمی‌خورند.
 */

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function middleware(request: NextRequest) {
  const host = (request.headers.get('host') || '').toLowerCase()
  // فقط روی دیپلوی علی‌بابا فعال است؛ روی آدرس عمومی preview و لوکال هیچ اثری ندارد
  if (!host.includes('fcapp.run') && !host.includes('aliyuncs.com')) {
    return NextResponse.next()
  }

  // درخواست‌های غیرمرورگر (هیلث‌چک دیپلوی، API، curl) رها می‌شوند
  const accept = request.headers.get('accept') || ''
  if (!accept.includes('text/html')) {
    return NextResponse.next()
  }

  const { pathname, search } = request.nextUrl
  const target = `${DEFAULT_PUBLIC_BASE_URL}${pathname}${search}`
  const safeTarget = escapeHtml(target)

  const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${safeTarget}">
<title>در حال انتقال به نسخهٔ اصلی…</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; background: #f8fafc;
         min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
  .card { max-width: 420px; background: #fff; border: 1px solid #e2e8f0; border-radius: 20px;
          padding: 32px 28px; text-align: center; box-shadow: 0 8px 30px rgba(2,6,23,.06); }
  .icon { width: 56px; height: 56px; border-radius: 16px; background: #7c3aed; color: #fff;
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
    <div class="icon">↗</div>
    <h1>این نسخه، دیتای تازه ندارد</h1>
    <p>این آدرس فقط داخل پنل سرور باز می‌شود و آخرین تحویل‌های شاگردها را نشان نمی‌دهد.
       نسخهٔ اصلی برنامه — که هم برای تو و هم برای شاگردها کار می‌کند — این آدرس است:</p>
    <a id="go" class="btn" href="${safeTarget}">رفتن به نسخهٔ اصلی</a>
    <p class="hint">چند لحظه بعد خودکار منتقل می‌شوی…</p>
  </div>
  <script>try { location.replace(document.getElementById('go').href) } catch (e) {}</script>
</body>
</html>`

  return new NextResponse(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

export const config = {
  // همهٔ مسیرها به‌جز API و فایل‌های استاتیک
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|robots.txt|logo.svg).*)'],
}
