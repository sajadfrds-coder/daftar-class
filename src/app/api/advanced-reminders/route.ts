import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, canWrite } from '@/lib/rbac'
import {
  getAdvancedSettings,
  setAdvancedSettings,
  autoProposeMakeup,
  getReminderAnalytics,
  runAdvancedReminders,
  detectNoShow,
  sendEscalatedPreSessionReminder,
  sendStreakProtectionWarnings,
  sendGroupReminders,
  checkAndNotifyParent,
  sendPreClassChecklist,
  sendPostClassFollowUp,
  sendReEngagementCampaign,
  type AdvancedReminderSettings,
} from '@/lib/advanced-reminders'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * یادآور پیشرفته v2.
 *
 * GET  /api/advanced-reminders              — تنظیمات
 * GET  /api/advanced-reminders?analytics=1  — آمار یادآورها
 *
 * POST /api/advanced-reminders              — به‌روزرسانی تنظیمات
 * POST { action: 'auto_makeup', sessionId }
 * POST { action: 'run_now' }
 * POST { action: 'run_<function>' }
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // گارد احراز هویت: فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny

  try {
    const { searchParams } = new URL(request.url)
    const analytics = searchParams.get('analytics')

    if (analytics) {
      const stats = await getReminderAnalytics()
      return NextResponse.json({ ok: true, analytics: stats })
    }

    const settings = await getAdvancedSettings()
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

    if (!body.action || body.action === 'update_settings') {
      const { action: _drop, ...rest } = body
      void _drop
      const patch: Partial<AdvancedReminderSettings> = rest as Partial<AdvancedReminderSettings>
      const settings = await setAdvancedSettings(patch)
      return NextResponse.json({ ok: true, settings })
    }

    const { action } = body as { action: string }

    if (action === 'auto_makeup') {
      const { sessionId } = body as { sessionId: string }
      if (!sessionId) return NextResponse.json({ error: 'sessionId الزامی است' }, { status: 400 })
      const result = await autoProposeMakeup(sessionId)
      return NextResponse.json({ ok: result.ok, proposedTime: result.proposedTime })
    }

    if (action === 'run_now') {
      await runAdvancedReminders()
      return NextResponse.json({ ok: true, message: 'همهٔ یادآورهای پیشرفته اجرا شدند' })
    }

    if (action === 'run_noshow') {
      const n = await detectNoShow()
      return NextResponse.json({ ok: true, detected: n })
    }

    if (action === 'run_escalation') {
      const n = await sendEscalatedPreSessionReminder()
      return NextResponse.json({ ok: true, sent: n })
    }

    if (action === 'run_streak') {
      const n = await sendStreakProtectionWarnings()
      return NextResponse.json({ ok: true, sent: n })
    }

    if (action === 'run_group') {
      const n = await sendGroupReminders()
      return NextResponse.json({ ok: true, sent: n })
    }

    if (action === 'run_parent') {
      const n = await checkAndNotifyParent()
      return NextResponse.json({ ok: true, sent: n })
    }

    if (action === 'run_checklist') {
      const n = await sendPreClassChecklist()
      return NextResponse.json({ ok: true, sent: n })
    }

    if (action === 'run_followup') {
      const n = await sendPostClassFollowUp()
      return NextResponse.json({ ok: true, sent: n })
    }

    if (action === 'run_reengagement') {
      const n = await sendReEngagementCampaign()
      return NextResponse.json({ ok: true, sent: n })
    }

    return NextResponse.json({ error: 'action نامعتبر' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
