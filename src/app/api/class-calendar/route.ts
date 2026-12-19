import { NextResponse } from 'next/server'
import {
  getDayCalendar,
  getWeekCalendar,
  getMonthCalendar,
  bulkCreateSessions,
  setSessionStatus,
  bulkAction,
  markDayAsHeld,
  copyWeekSchedule,
  formatWeekCalendarHtml,
  formatDayCalendarHtml,
  type SessionStatus,
  type BulkAction as BulkActionType,
} from '@/lib/class-calendar'
import { teacherOnly, teacherContext, assertOwnedStudent, HttpError } from '@/lib/rbac'
import { entomb } from '@/lib/tombstones'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * تقویم محتوایی کلاس‌ها.
 *
 * GET  /api/class-calendar?view=day&date=<ISO>
 * GET  /api/class-calendar?view=week
 * GET  /api/class-calendar?view=month
 * GET  /api/class-calendar?view=week&format=telegram
 *
 * POST /api/class-calendar { action: 'bulk_create', studentIds, dates, durationMin, topics }
 * POST /api/class-calendar { action: 'set_status', sessionId, status }
 * POST /api/class-calendar { action: 'bulk_action', sessionIds, bulkAction }
 * POST /api/class-calendar { action: 'mark_day_held', date }
 * POST /api/class-calendar { action: 'copy_week' }
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // گارد احراز هویت: تقویم کلاس‌ها فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    // اپدیت فوق‌سنگین — بیننده برای مالکیت‌سنجی دیدها؛ GET قبلاً جلسات همهٔ
    // استادهای دیتابیس را به هر استادِ واردشده نشان می‌داد
    const viewer = await teacherContext(request)
    const { searchParams } = new URL(request.url)
    const view = searchParams.get('view') || 'week'
    const dateStr = searchParams.get('date')
    const format = searchParams.get('format')
    const date = dateStr ? new Date(dateStr) : new Date()

    if (view === 'day') {
      const day = await getDayCalendar(date, viewer)
      if (format === 'telegram') {
        return NextResponse.json({ ok: true, text: formatDayCalendarHtml(day) })
      }
      return NextResponse.json({ ok: true, day })
    }

    if (view === 'month') {
      const month = await getMonthCalendar(date, viewer)
      return NextResponse.json({ ok: true, month })
    }

    // week (default)
    const week = await getWeekCalendar(date, viewer)
    if (format === 'telegram') {
      return NextResponse.json({ ok: true, text: formatWeekCalendarHtml(week) })
    }
    return NextResponse.json({ ok: true, week })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  // گارد احراز هویت: ثبت گروهی/تغییر وضعیت/کپی هفته فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const body = await safeJson<Record<string, any>>(request)
    const { action } = body as { action: string }

    // ——— ثبت یکجای چند جلسه ———
    if (action === 'bulk_create') {
      const { studentIds, dates, durationMin, topics } = body as {
        studentIds: string[]
        dates: string[]
        durationMin: number
        topics: string
      }
      if (!studentIds?.length || !dates?.length || !durationMin) {
        return NextResponse.json({ error: 'studentIds, dates, durationMin الزامی هستند' }, { status: 400 })
      }
      // مرحلهٔ ۱۰ ممیزی (P1) — ثبت جلسه برای شاگردِ استادِ دیگر → 404
      const teacher = await teacherContext(request)
      for (const sid of studentIds) await assertOwnedStudent(teacher, String(sid))
      const result = await bulkCreateSessions({ studentIds, dates, durationMin, topics: topics || '' })
      return NextResponse.json({ ok: true, ...result })
    }

    // ——— تغییر وضعیت یک جلسه ———
    if (action === 'set_status') {
      const { sessionId, status } = body as { sessionId: string; status: SessionStatus }
      if (!sessionId || !status) {
        return NextResponse.json({ error: 'sessionId و status الزامی هستند' }, { status: 400 })
      }
      const validStatuses: SessionStatus[] = ['held', 'canceled', 'makeup']
      if (!validStatuses.includes(status)) {
        return NextResponse.json({ error: 'status نامعتبر' }, { status: 400 })
      }
      // آپدیت بزرگ — مالکیت‌سنجی: جلسهٔ استاد دیگر قابل دستکاری توسط معلم دیگر نیست
      const teacher = await teacherContext(request)
      const row = await (await import('@/lib/db')).db.session.findUnique({ where: { id: String(sessionId) }, select: { studentId: true } })
      if (!row) return NextResponse.json({ error: 'جلسه پیدا نشد' }, { status: 404 })
      await assertOwnedStudent(teacher, row.studentId)
      const result = await setSessionStatus(sessionId, status)
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 })
      }
      return NextResponse.json({ ok: true })
    }

    // ——— عملیات یکجا روی چند جلسه ———
    if (action === 'bulk_action') {
      const { sessionIds, bulkAction: act } = body as {
        sessionIds: string[]
        bulkAction: BulkActionType
      }
      if (!sessionIds?.length || !act) {
        return NextResponse.json({ error: 'sessionIds و bulkAction الزامی هستند' }, { status: 400 })
      }
      // آپدیت بزرگ — مالکیت‌سنجی همهٔ جلسات + سنگ‌مزار برای حذف گروهی
      // (قبلاً delete بدون entomb بود و echo سینک، جلسهٔ حذف‌شده را زنده می‌کرد)
      const teacher = await teacherContext(request)
      const { db } = await import('@/lib/db')
      const rows = await db.session.findMany({ where: { id: { in: sessionIds.map(String) } }, select: { id: true, studentId: true } })
      for (const r of rows) await assertOwnedStudent(teacher, r.studentId)
      if (rows.length !== sessionIds.length) throw new HttpError(404, 'یکی از جلسات پیدا نشد')
      if (act === 'delete') await entomb('sessions', rows.map((r) => r.id))
      const result = await bulkAction(sessionIds.map(String), act)
      return NextResponse.json({ ok: true, ...result })
    }

    // ——— علامت‌گذاری همهٔ جلسات روز به‌عنوان برگزار ———
    if (action === 'mark_day_held') {
      const { date } = body as { date: string }
      if (!date) {
        return NextResponse.json({ error: 'date الزامی است' }, { status: 400 })
      }
      // اپدیت فوق‌سنگین — مالکیت‌سنجی: «تیک همهٔ امروز» قبلاً جلساتِ همهٔ استادها را
      // برای هر استادِ واردشده تیک می‌زد (در دی‌بی تک‌استادی بی‌اثر، در چنداستادی خط)
      const teacher = await teacherContext(request)
      const result = await markDayAsHeld(new Date(date), teacher)
      return NextResponse.json({ ok: true, ...result })
    }

    // ——— کپی برنامهٔ هفته ———
    if (action === 'copy_week') {
      const teacher = await teacherContext(request)
      const result = await copyWeekSchedule(new Date(), teacher)
      return NextResponse.json({ ok: true, ...result })
    }

    return NextResponse.json({ error: 'action نامعتبر' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
