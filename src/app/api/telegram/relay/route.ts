import { NextResponse } from 'next/server'
import { getTelegram, parseTelegramUpdate, processUpdate } from '@/lib/telegram'

/**
 * مقصد رلهٔ آپدیت‌ها — نسخهٔ ابری (همیشه‌آنلاین) پیام‌های ربات را همین‌جا
 * می‌فرستد تا در دیتابیس زندهٔ همین نمونهٔ اصلی (پنل استاد) پردازش شوند.
 *
 * امنیت: هدر x-telegram-relay-secret باید با رمز مشترکِ تنظیمات تلگرام یکی باشد.
 * پردازش در پس‌زمینه انجام می‌شود و پاسخ فوری (۲۰۰) برمی‌گردد تا نسخهٔ ابری
 * منتظر نماند — تلگرام هم سریع جواب بگیرد.
 *
 * POST /api/telegram/relay  ← فقط نسخهٔ ابری (با رمز)
 */
export async function POST(request: Request) {
  try {
    const t = await getTelegram()
    // ربات تنظیم نشده یا رمز رله تولید نشده — نسخهٔ ابری خودش پردازش می‌کند
    if (!t?.botToken || !t.webhookSecret) return new NextResponse(null, { status: 503 })

    const provided = request.headers.get('x-telegram-relay-secret') || ''
    if (provided !== t.webhookSecret) return new NextResponse(null, { status: 401 })

    let raw: unknown
    try {
      raw = await request.json()
    } catch {
      // بدنهٔ خراب — بپذیر و رد شو (تا دوباره فرستاده نشود)
      return new NextResponse(null, { status: 200 })
    }

    const u = parseTelegramUpdate(raw)
    if (u) {
      void processUpdate(u)
        .then(() => {
          // سینک فوری (نسخهٔ ۱۵): تغییر داده از رله هم همان لحظه push می‌شود
          import('@/lib/sync').then(({ kickSync }) => kickSync()).catch(() => {})
        })
        .catch((e) => console.error('[telegram] relay process failed', e))
    }
    return new NextResponse(null, { status: 200 })
  } catch (e) {
    console.error('POST /api/telegram/relay error', e)
    // خطای داخلی: ۵۰۰ بده تا نسخهٔ ابری بداند پردازش نشد و خودش پردازش کند
    return new NextResponse(null, { status: 500 })
  }
}
