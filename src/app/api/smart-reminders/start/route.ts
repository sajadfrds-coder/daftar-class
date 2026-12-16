import { NextResponse } from 'next/server'
import { startSmartReminderScheduler } from '@/lib/smart-reminder-scheduler'
import { teacherOnly } from '@/lib/rbac'

/**
 * شروع زمان‌بند یادآور هوشمند.
 * POST /api/smart-reminders/start
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  // گارد احراز هویت: شروع زمان‌بند فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    startSmartReminderScheduler()
    return NextResponse.json({ ok: true, message: 'زمان‌بند یادآور شروع شد' })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
