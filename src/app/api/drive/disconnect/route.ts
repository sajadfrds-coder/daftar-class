import { NextResponse } from 'next/server'
import { teacherOnly } from '@/lib/rbac'
import { getDrive, setSetting } from '@/lib/settings'

export async function POST(request: Request) {
  try {
    // دور ۱۲ — دروازهٔ ورود: قطع اتصال درایو (نابودی refreshToken) فقط از دستِ استادِ واردشده
    const deny = await teacherOnly(request)
    if (deny) return deny
    const drive = await getDrive()
    if (drive) {
      // نسخهٔ ۳۲ — قطع اتصال فقط refreshToken را می‌پاکد؛ clientId/clientSecret/teacherEmail
      // می‌مانند تا اتصال دوباره و هم‌رسانی پوشه‌ها بدون تنظیم دوباره کار کند
      await setSetting('drive', {
        clientId: drive.clientId,
        clientSecret: drive.clientSecret,
        refreshToken: undefined,
        teacherEmail: drive.teacherEmail,
      })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('POST /api/drive/disconnect error', e)
    return NextResponse.json({ error: 'قطع اتصال ناموفق بود' }, { status: 500 })
  }
}
