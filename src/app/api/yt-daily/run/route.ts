import { NextResponse } from 'next/server'
import { runDailyYtAssignment } from '@/lib/yt-daily'

/**
 * اجرای دستی تکلیف روزانه یوتیوب (برای تست یا «همین الان بفرست»).
 * POST /api/yt-daily/run
 *
 * این مسیر فقط تریگر می‌زند — خود ارکستراتور idempotent است و اگر
 * امروز قبلاً ارسال شده باشد، دوباره ارسال نمی‌کند.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST() {
  try {
    const result = await runDailyYtAssignment()
    return NextResponse.json({ ok: true, result })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'خطای اجرای دستی'
    console.error('POST /api/yt-daily/run error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
