import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { buildWorkbookBuffer } from '@/lib/export-builder'

/** خروجی اکسل کل داده‌ها — شاگردها، جلسات، تکالیف و تحویلی‌ها
 *  (ساخت ورک‌بوک در lib/export-builder مشترک با دستور /export ربات) */

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const buffer = await buildWorkbookBuffer()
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
