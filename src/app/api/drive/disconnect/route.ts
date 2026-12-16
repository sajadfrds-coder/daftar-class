import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, canWrite } from '@/lib/rbac'
import { getDrive, setSetting } from '@/lib/settings'

export async function POST(request: Request) {
    const deny = await teacherOnly(request)
    if (deny) return deny
    // مرحلهٔ ۱۲ ممیزی (P1) — viewer فقط‌خواندن: mutation بدون canWrite بسته
    const _t12 = await teacherContext(request)
    if (!canWrite(_t12.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
  try {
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
