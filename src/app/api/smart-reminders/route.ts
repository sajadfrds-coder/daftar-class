import { NextResponse } from 'next/server'
import {
  getReminderSettings,
  setReminderSettings,
  cancelSessionWithReason,
  proposeReschedule,
  notifyAbsence,
  runSmartReminders,
  sendPreSessionReminders,
  sendTaskReminders,
  sendMorningBrief,
  sendPostSessionSurvey,
  type ReminderSettings,
} from '@/lib/smart-reminders'
import { teacherOnly, teacherContext, canWrite } from '@/lib/rbac'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * یادآور هوشمند جلسات.
 *
 * GET  /api/smart-reminders              — تنظیمات فعلی
 * POST /api/smart-reminders              — به‌روزرسانی تنظیمات
 * POST /api/smart-reminders { action: 'cancel', sessionId, reason?, rescheduleProposal? }
 * POST /api/smart-reminders { action: 'reschedule', sessionId, proposedTime, note? }
 * POST /api/smart-reminders { action: 'absence', sessionId, reason? }
 * POST /api/smart-reminders { action: 'run_now' }
 * POST /api/smart-reminders { action: 'run_pre_session' }
 * POST /api/smart-reminders { action: 'run_task_reminders' }
 * POST /api/smart-reminders { action: 'run_morning_brief' }
 * POST /api/smart-reminders { action: 'run_post_survey' }
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // گارد احراز هویت: تنظیمات یادآور فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const settings = await getReminderSettings()
    return NextResponse.json({ ok: true, settings })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  // مرحلهٔ ۱۲ ممیزی (P1) — viewer فقط‌خواندن: mutation بدون canWrite بسته
  const _t12 = await teacherContext(request)
  if (!canWrite(_t12.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
  try {
    const body = await safeJson<Record<string, any>>(request) as Record<string, unknown>

    // ——— به‌روزرسانی تنظیمات ———
    if (!body.action || body.action === 'update_settings') {
      const { action: _drop, ...rest } = body
      void _drop
      const patch: Partial<ReminderSettings> = rest as Partial<ReminderSettings>
      const settings = await setReminderSettings(patch)
      return NextResponse.json({ ok: true, settings })
    }

    const { action } = body as { action: string }

    // ——— لغو با دلیل + جایگزین ———
    if (action === 'cancel') {
      const { sessionId, reason, rescheduleProposal, cancelledBy } = body as {
        sessionId: string
        reason?: string
        rescheduleProposal?: string
        cancelledBy?: 'teacher' | 'student' | 'system'
      }
      if (!sessionId) return NextResponse.json({ error: 'sessionId الزامی است' }, { status: 400 })
      const result = await cancelSessionWithReason(
        sessionId,
        cancelledBy || 'system',
        reason,
        rescheduleProposal
      )
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
      return NextResponse.json({ ok: true })
    }

    // ——— پیشنهاد زمان جایگزین ———
    if (action === 'reschedule') {
      const { sessionId, proposedTime, note } = body as {
        sessionId: string
        proposedTime: string
        note?: string
      }
      if (!sessionId || !proposedTime) {
        return NextResponse.json({ error: 'sessionId و proposedTime الزامی هستند' }, { status: 400 })
      }
      const result = await proposeReschedule(sessionId, proposedTime, note)
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 })
      return NextResponse.json({ ok: true })
    }

    // ——— گزارش عدم حضور ———
    if (action === 'absence') {
      const { sessionId, reason } = body as { sessionId: string; reason?: string }
      if (!sessionId) return NextResponse.json({ error: 'sessionId الزامی است' }, { status: 400 })
      await notifyAbsence(sessionId, reason)
      return NextResponse.json({ ok: true })
    }

    // ——— اجرای دستی ———
    if (action === 'run_now') {
      await runSmartReminders()
      return NextResponse.json({ ok: true, message: 'همهٔ یادآورها اجرا شدند' })
    }

    if (action === 'run_pre_session') {
      const sent = await sendPreSessionReminders()
      return NextResponse.json({ ok: true, sent })
    }

    if (action === 'run_task_reminders') {
      const sent = await sendTaskReminders()
      return NextResponse.json({ ok: true, sent })
    }

    if (action === 'run_morning_brief') {
      const sent = await sendMorningBrief()
      return NextResponse.json({ ok: true, sent })
    }

    if (action === 'run_post_survey') {
      const sent = await sendPostSessionSurvey()
      return NextResponse.json({ ok: true, sent })
    }

    return NextResponse.json({ error: 'action نامعتبر' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
