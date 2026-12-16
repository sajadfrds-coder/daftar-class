import { NextResponse } from 'next/server'
import { runDailyYtAssignment } from '@/lib/yt-daily'
import { teacherOnly, teacherContext, canWrite } from '@/lib/rbac'

/**
 * اجرای دستی تکلیف روزانه یوتیوب (برای تست یا «همین الان بفرست»).
 * POST /api/yt-daily/run
 *
 * این مسیر فقط تریگر می‌زند — خود ارکستراتور idempotent است و اگر
 * امروز قبلاً ارسال شده باشد، دوباره ارسال نمی‌کند.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  // مرحلهٔ ۱۲ ممیزی (P1) — viewer فقط‌خواندن: mutation بدون canWrite بسته
  const _t12 = await teacherContext(request)
  if (!canWrite(_t12.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
  try {
    const result = await runDailyYtAssignment()
    return NextResponse.json({ ok: true, result })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'خطای اجرای دستی'
    console.error('POST /api/yt-daily/run error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
