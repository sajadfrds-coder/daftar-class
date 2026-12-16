import { NextResponse, type NextRequest } from 'next/server'
import { DEFAULT_PUBLIC_BASE_URL } from '@/lib/public-url'

/**
 * هدایت مرورگرِ «دیپلوی داخلی علی‌بابا» به «آدرس عمومی» برنامه.
 *
 * نکتهٔ حیاتی: درخواست‌هایی که از آدرس عمومی (preview-…space-z.ai) می‌آیند، از داخل
 * تونلِ پلتفرم رد می‌شوند و هاستِ داخلی (ws-cb-…fcapp.run) دارند؛ اما پروکسی پلتفرم
 * سرصفحهٔ «abc: preview-chat-…» را به آن‌ها می‌چسباند. این سرصفحه یعنی «این درخواست
 * خودِ آدرس عمومی است» و هرگز نباید هدایت شود — وگرنه مرورگر بین دو آدرس حلقهٔ
 * بی‌نهایت می‌افتد و صفحه روی «در حال انتقال…» می‌ماند.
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
  // ——— مرحلهٔ ۱ (امنیت): گارد Origin برای متدهای تغییردهندهٔ /api ———
  // CSRF دفاع تکمیلی کنار SameSite=Lax: مرورگر روی همهٔ POSTها سرصفحهٔ Origin
  // می‌فرستد؛ اگر مبدأ با هاست برنامه یکی نباشد، درخواست از سایت دیگر است → ۴۰۳.
  // بدون Origin (سرور-به-سرور: تلگرام، سینک، curl) رها می‌شود — CSRF مرورگری نیست.
  {
    const { pathname } = request.nextUrl
    const mutating = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
    if (pathname.startsWith('/api') && mutating.has(request.method)) {
      const origin = request.headers.get('origin')
      if (origin) {
        const hostHeader = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').toLowerCase()
        const publicHost = new URL(DEFAULT_PUBLIC_BASE_URL).host.toLowerCase()
        // درخواست‌های آدرس عمومی از تونل پلتفرم (نشانگر abc) هاست داخلی دارند
        const viaTunnel = (request.headers.get('abc') || '').toLowerCase().startsWith('preview-')
        let originHost = ''
        try {
          originHost = new URL(origin).host.toLowerCase()
        } catch {
          originHost = ''
        }
        const sameHost = hostHeader !== '' && originHost === hostHeader
        const samePublic = originHost === publicHost
        if (!sameHost && !samePublic && !viaTunnel) {
          return new NextResponse(JSON.stringify({ error: 'درخواست بین‌دامنه‌ای مجاز نیست' }), {
            status: 403,
            headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
          })
        }
      }
      // فقط گارد Origin — ادامهٔ پردازش بدون هیچ دست‌کاری دیگری
      return NextResponse.next()
    }
  }

  const host = (request.headers.get('host') || '').toLowerCase()
  // فقط هاستِ پنل داخلی علی‌بابا (دیپلوی قدیمی) هدایت می‌شود؛
  // دامنه‌های جدید (مثل نسخهٔ منتشرشده) هرگز — حتی اگر روی زیردامنهٔ علی‌بابا باشند
  if (!host.startsWith('rcfapmgd-deploy-tkaxhlcemc')) {
    return NextResponse.next()
  }

  // ★ درخواست‌های آدرس عمومی که از تونل preview می‌آیند (سرصفحهٔ abc) هرگز هدایت
  //   نمی‌شوند — این همان حلقهٔ بی‌نهایت «در حال انتقال» بود.
  const abc = (request.headers.get('abc') || '').toLowerCase()
  if (abc.startsWith('preview-')) {
    return NextResponse.next()
  }

  // درخواست‌های غیرمرورگر (هیلث‌چک، API، curl) رها می‌شوند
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
<meta id="mf" http-equiv="refresh" content="3; url=${safeTarget}">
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
  .url { display: block; margin-top: 12px; font-size: 12px; color: #64748b; direction: ltr;
         unicode-bidi: embed; word-break: break-all; }
  .err { display: none; margin-top: 16px; padding: 12px; border-radius: 12px; background: #fef2f2;
         border: 1px solid #fecaca; color: #b91c1c; font-size: 13px; line-height: 1.9; }
</style>
</head>
<body>
  <div class="card">
    <div class="icon">↗</div>
    <h1>این نسخه، دیتای تازه ندارد</h1>
    <p>این آدرس فقط داخل پنل سرور باز می‌شود و آخرین تحویل‌های شاگردها را نشان نمی‌دهد.
       نسخهٔ اصلی برنامه — که هم برای تو و هم برای شاگردها کار می‌کند — این آدرس است:</p>
    <a id="go" class="btn" href="${safeTarget}">رفتن به نسخهٔ اصلی</a>
    <span class="url">${safeTarget}</span>
    <p class="hint">چند لحظه بعد خودکار منتقل می‌شوی…</p>
    <div id="err" class="err">
      انتقال خودکار متوقف شد تا صفحه در حلقه نیفتد.<br>
      روی دکمهٔ بالا بزن؛ اگر هم باز نشد، چند دقیقه بعد دوباره امتحان کن.
    </div>
  </div>
  <script>
    try {
      var go = document.getElementById('go');
      var mf = document.getElementById('mf');
      var href = go.href;
      var key = 'mw-hop:' + href;
      var hops = parseInt(sessionStorage.getItem(key) || '0', 10) + 1;
      sessionStorage.setItem(key, String(hops));
      if (hops > 2) {
        // احتمال حلقه — رفرش خودکار را خاموش کن و پیام خطا نشان بده
        if (mf) { mf.removeAttribute('http-equiv'); mf.setAttribute('content', '9999'); }
        document.getElementById('err').style.display = 'block';
        sessionStorage.removeItem(key);
      } else if (location.href !== href) {
        location.replace(href);
      } else {
        if (mf) { mf.removeAttribute('http-equiv'); mf.setAttribute('content', '9999'); }
      }
    } catch (e) {}
  </script>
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
  // همهٔ مسیرها به‌جز فایل‌های استاتیک (API برای گارد Origin داخل است)
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|logo.svg).*)'],
}
