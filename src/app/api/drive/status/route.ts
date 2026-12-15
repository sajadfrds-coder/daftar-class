import { NextResponse } from 'next/server'
import { teacherOnly } from '@/lib/rbac'
import { getDrive } from '@/lib/settings'
import { getAccessToken } from '@/lib/drive'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * نسخهٔ ۳۳ — سلامت‌سنج اتصال گوگل درایو استاد:
 *   configured — کلاینت‌آیدی/راز ذخیره شده؟
 *   connected — refreshToken هست؟
 *   alive     — توکن تازه‌سازی واقعاً جواب می‌دهد؟ (رفرش آزمایشی)
 * اگر توکن مرده باشد علت فارسی برمی‌گردد تا «خراب بودنِ» درایو
 * یک‌بار نگاه کردن مشخص شود، نه شکار خطای خام در لاگ.
 */
export async function GET(request: Request) {
  try {
    const deny = await teacherOnly(request)
    if (deny) return deny
    const drive = await getDrive()
    const configured = Boolean(drive?.clientId && drive?.clientSecret)
    const connected = Boolean(drive?.refreshToken)

    if (!configured) {
      return NextResponse.json({
        configured: false,
        connected: false,
        alive: false,
        errorFa: 'کلاینت‌آیدی و راز گوگل هنوز ذخیره نشده‌اند — فرم «بکاپ در گوگل درایو» را پر کن.',
      })
    }
    if (!connected) {
      return NextResponse.json({
        configured: true,
        connected: false,
        alive: false,
        errorFa: 'هنوز به گوگل وصل نشده‌ای — دکمهٔ «اتصال به گوگل درایو» را بزن و اجازه بده.',
      })
    }
    try {
      await getAccessToken(drive!)
      return NextResponse.json({ configured: true, connected: true, alive: true })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const expired = /invalid_grant|expired_or_revoked|Token has been expired|revoked/i.test(msg)
      return NextResponse.json({
        configured: true,
        connected: true,
        alive: false,
        errorFa: expired
          ? 'اتصال گوگل منقضی شده است — دکمهٔ «اتصال به گوگل درایو» را دوباره بزن و اجازه بده.'
          : `اتصال به گوگل ممکن نشد: ${msg.slice(0, 160)}`,
      })
    }
  } catch (e) {
    console.error('GET /api/drive/status error', e)
    return NextResponse.json({ error: 'بررسی وضعیت درایو ناموفق بود' }, { status: 500 })
  }
}
