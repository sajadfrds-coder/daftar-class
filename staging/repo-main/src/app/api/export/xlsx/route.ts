import { teacherOnly, teacherContext } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { buildWorkbookBuffer } from '@/lib/export-builder'

/** خروجی اکسل کل داده‌ها — شاگردها، جلسات، تکالیف و تحویلی‌ها
 *  (ساخت ورک‌بوک در lib/export-builder مشترک با دستور /export ربات) */

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    // مرحلهٔ ۱۰ ممیزی (P1) — اکسل فقط دادهٔ خودِ استاد (owner همه)
    const teacher = await teacherContext(request)
    const buffer = await buildWorkbookBuffer(teacher.role === 'owner' ? undefined : { teacherId: teacher.id })
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('دفتر-کلاس.xlsx')}`,
      },
    })
  } catch (e) {
    console.error('GET /api/export/xlsx error', e)
    return NextResponse.json({ error: 'ساخت فایل اکسل ناموفق بود' }, { status: 500 })
  }
}
