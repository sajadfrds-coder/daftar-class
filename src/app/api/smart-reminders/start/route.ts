import { NextResponse } from 'next/server'
import { startSmartReminderScheduler } from '@/lib/smart-reminder-scheduler'

/**
 * شروع زمان‌بند یادآور هوشمند.
 * POST /api/smart-reminders/start
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST() {
  try {
    startSmartReminderScheduler()
    return NextResponse.json({ ok: true, message: 'زمان‌بند یادآور شروع شد' })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
