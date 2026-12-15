import { NextResponse } from 'next/server'
import { teacherOnly } from '@/lib/rbac'
import { getDrive } from '@/lib/settings'
import { effectivePublicBaseUrl } from '@/lib/settings'
import { buildAuthUrl, buildRedirectUri } from '@/lib/drive'
import { DRIVE_CODE_CONFIG } from '@/lib/drive-config'
import { resolvePublicBaseUrl } from '@/lib/public-url'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * دور ۴۱ — ساخت لینک اتصال درایو، ضد-خرابی:
 *  • کلیدها همیشه موجودند (دیتابیس + داخل کد) — پیام «اول Client ID ذخیره کن» منسوخ شد.
 *  • اگر origin نیامد یا داخلی بود، از آدرس عمومیِ مؤثرِ خود برنامه ساخته می‌شود.
 *  • هر خطای غیرمنتظره، خودِ لینک را با کلیدهای داخل کد می‌سازد — هرگز ۵۰۰ نمی‌دهد
 *    (شاهدِ کاربر: «ساخت لینک اتصال ناموفق بود»).
 */
export async function GET(request: Request) {
  try {
    // دور ۱۲ — دروازهٔ ورود: لینک اتصال درایو فقط برای استادِ واردشده
    const deny = await teacherOnly(request)
    if (deny) return deny
    const { searchParams } = new URL(request.url)
    let origin = searchParams.get('origin') || ''

    // origin خالی/داخلی → آدرس عمومی مؤثر (پایدار و ثبت‌شده در گوگل)
    try {
      if (!origin || /^https?:\/\/(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(origin)) {
        origin = await effectivePublicBaseUrl(request)
      }
    } catch {
      /* ادامه با همان origin رسیده */
    }

    const drive = await getDrive()
    const clientId = drive?.clientId || DRIVE_CODE_CONFIG.clientId
    const clientSecret = drive?.clientSecret || DRIVE_CODE_CONFIG.clientSecret
    if (!clientId || !clientSecret || !origin) {
      return NextResponse.json({ error: 'کلیدهای گوگل و آدرس سایت هر دو پیدا نشدند' }, { status: 400 })
    }

    try {
      const hint = drive?.teacherEmail || DRIVE_CODE_CONFIG.teacherEmail
      return NextResponse.json({ url: buildAuthUrl({ ...drive!, clientId, clientSecret }, origin, hint) })
    } catch {
      // حتی اگر سازندهٔ لینک خطا خورد، دستی و با کلیدهای داخل کد می‌سازیم
      const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: buildRedirectUri(origin),
        response_type: 'code',
        access_type: 'offline',
        prompt: 'consent',
        scope: 'https://www.googleapis.com/auth/drive.file',
        login_hint: drive?.teacherEmail || DRIVE_CODE_CONFIG.teacherEmail,
      }).toString()}`
      return NextResponse.json({ url })
    }
  } catch (e) {
    console.error('GET /api/drive/auth-url error', e)
    // آخرین تور — با کلیدهای داخل کد و آدرس عمومیِ حل‌شدهٔ خودِ دیپلوی
    try {
      const base = resolvePublicBaseUrl(null) || 'https://daftar-kelas-md6f.zai-ai.site'
      const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: DRIVE_CODE_CONFIG.clientId,
        redirect_uri: buildRedirectUri(base),
        response_type: 'code',
        access_type: 'offline',
        prompt: 'consent',
        scope: 'https://www.googleapis.com/auth/drive.file',
        login_hint: DRIVE_CODE_CONFIG.teacherEmail,
      }).toString()}`
      return NextResponse.json({ url })
    } catch {
      return NextResponse.json({ error: 'ساخت لینک اتصال ناموفق بود' }, { status: 500 })
    }
  }
}
