import { NextResponse } from 'next/server'
import { getTelegram, parseTelegramUpdate, processUpdateOrdered } from '@/lib/telegram'
import { secureCompare } from '@/lib/secure-compare'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * مقصد رلهٔ آپدیت‌ها — نسخهٔ ابری (همیشه‌آنلاین) پیام‌های ربات را همین‌جا
 * می‌فرستد تا در دیتابیس زندهٔ همین نمونهٔ اصلی (پنل استاد) پردازش شوند.
 *
 * امنیت: هدر x-telegram-relay-secret باید با رمز مشترکِ تنظیمات تلگرام یکی باشد
 * (دور ۲۳: مقایسه زمان-ثابت). پردازش در پس‌زمینه انجام می‌شود و پاسخ فوری
 * (۲۰۰) برمی‌گردد تا نسخهٔ ابری منتظر نماند — تلگرام هم سریع جواب بگیرد.
 *
 * POST /api/telegram/relay  ← فقط نسخهٔ ابری (با رمز)
 */
export async function POST(request: Request) {
  try {
    const t = await getTelegram()
    // ربات تنظیم نشده یا رمز رله تولید نشده — نسخهٔ ابری خودش پردازش می‌کند
    if (!t?.botToken || !t.webhookSecret) return new NextResponse(null, { status: 503 })

    const provided = request.headers.get('x-telegram-relay-secret') || ''
    if (!secureCompare(provided, t.webhookSecret)) return new NextResponse(null, { status: 401 })

    let raw: unknown
    try {
      raw = await safeJson<Record<string, any>>(request)
    } catch {
      // بدنهٔ خراب — بپذیر و رد شو (تا دوباره فرستاده نشود)
      return new NextResponse(null, { status: 200 })
    }

    const u = parseTelegramUpdate(raw)
    if (u) {
      // ——— ماژول ارسال چندفایلی: اگر شاگرد در حال ارسال چندفایلی است ———
      // فایل/متن به submission-multi.ts هدایت می‌شود قبل از پردازش عادی
      // دور ۸۴: دستورها («/») این‌جا هم زنده‌اند — گاردِ مشترک داخلِ ماژول است
      try {
        const { checkPendingSubmission, checkPendingSubmissionText } = await import('@/lib/submission-multi')
        if (u.media && await checkPendingSubmission(u)) return new NextResponse(null, { status: 200 })
        if (u.text && await checkPendingSubmissionText(u)) return new NextResponse(null, { status: 200 })
      } catch { /* خطای ماژول — پردازش عادی ادامه می‌یابد */ }

      // نسخهٔ ۲۸: پردازش نوبتیِ هر چت — بدون ترتیب، دوتپیدن سریع دکمه‌ها
      // می‌توانست پاسخ‌ها را جابه‌جا برگرداند (منوی غلط/بازگشتِ خراب)
      void processUpdateOrdered(u)
        .catch((e) => console.error('[telegram] relay process failed', e))
        .finally(() => {
          // سینک فوری (نسخهٔ ۱۵): در finally نه فقط روی موفقیت — پردازشی که
          // خطا داده هم ممکن است داده را نیمه تغییر داده باشد؛ push بزن
          import('@/lib/sync').then(({ kickSync }) => kickSync()).catch(() => {})
        })
    }
    return new NextResponse(null, { status: 200 })
  } catch (e) {
    console.error('POST /api/telegram/relay error', e)
    // خطای داخلی: ۵۰۰ بده تا نسخهٔ ابری بداند پردازش نشد و خودش پردازش کند
    return new NextResponse(null, { status: 500 })
  }
}
