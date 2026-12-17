import { NextResponse } from 'next/server'
import { buildGoogleAuthUrl } from '@/lib/yt-daily'
import { teacherOnly } from '@/lib/rbac'

/**
 * شروع جریان OAuth برای اتصال حساب Google YouTube مدیر.
 * GET /api/yt-daily/oauth/start
 * برمی‌گرداند: { url } — ربات/پنل کاربر را به این URL هدایت می‌کند.
 * اپدیت فوق‌سنگین (P0) — این مسیر قبلاً بدون احراز بود: هر کاربری از اینترنت
 * می‌توانست جریان OAuth را «با اکانت خودش» کامل کند و پلی‌لیستش تکلیف روزانهٔ
 * همهٔ شاگردها می‌شد (login-CSRF).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const url = await buildGoogleAuthUrl()
    if (!url) {
      return NextResponse.json(
        { error: 'Google OAuth client پیکربندی نشده — ابتدا Client ID و Client Secret را در تنظیمات درایو وارد کنید.' },
        { status: 400 }
      )
    }
    // به‌جای برگرداندن JSON، کاربر را مستقیم ریدایرکت کن (راحت‌تر برای مرورگر)
    return NextResponse.redirect(url)
  } catch (e) {
    const message = e instanceof Error ? e.message : 'خطای ساخت لینک OAuth'
    console.error('GET /api/yt-daily/oauth/start error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
