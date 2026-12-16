import { NextResponse } from 'next/server'
import { startSmartReminderScheduler } from '@/lib/smart-reminder-scheduler'
import { teacherOnly, teacherContext, canWrite } from '@/lib/rbac'

/**
 * شروع زمان‌بند یادآور هوشمند.
 * POST /api/smart-reminders/start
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
    startSmartReminderScheduler()
    return NextResponse.json({ ok: true, message: 'زمان‌بند یادآور شروع شد' })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
