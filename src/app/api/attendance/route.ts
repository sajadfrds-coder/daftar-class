import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, assertOwnedStudent, canWrite, errorResponse } from '@/lib/rbac'
import { db } from '@/lib/db'
import { getAttendanceStats, setArrivalStatus, clearAttendanceCache, type ArrivalStatus } from '@/lib/attendance'
import { ATTENDANCE_STATUSES } from '@/lib/attendance-shared'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * مدیریت حضور و غیاب پیشرفته.
 * GET  /api/attendance?studentId=<id>        — آمار حضور شاگرد
 * POST /api/attendance { items: [{ sessionId, attendance, lateMin?, attendanceNote? }] } — ثبت دسته‌ای
 *      (فرمتِ مصرف‌کننده‌های UI: schedule-view و student-360-view)
 * POST /api/attendance { sessionId, status, lateMin?, reason? } — ثبت تک‌ردیف (فرمت قدیمی/عمومی)
 * دور ۵۸ — فرمتِ items در بازنویسیِ «mega» گم شده بود و هر دو پنلِ حضور ۴۰۰ می‌گرفتند.
 */
interface AttendanceItem {
  sessionId: string
  attendance: string
  lateMin?: number | null
  attendanceNote?: string | null
}
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // گارد احراز هویت: فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny

  try {
    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('studentId')
    // مرحلهٔ ۱۰ ممیزی (P1) — دادهٔ شاگردِ استادِ دیگر → 404
    if (studentId) {
      const teacher = await teacherContext(request)
      await assertOwnedStudent(teacher, studentId)
    }
    if (!studentId) {
      return NextResponse.json({ error: 'studentId الزامی است' }, { status: 400 })
    }
    const from = searchParams.get('from')
    const to = searchParams.get('to')
    const stats = await getAttendanceStats(
      studentId,
      from ? new Date(from) : undefined,
      to ? new Date(to) : undefined
    )
    return NextResponse.json({ ok: true, stats })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  // گارد احراز هویت: فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny

  try {
    const body = await safeJson<Record<string, any>>(request)
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    }
    const validStatuses: ArrivalStatus[] = ['present', 'late', 'excused', 'absent']

    // ——— مسیر دسته‌ای (items) — همان چیزی که هر دو پنل UI می‌فرستند ———
    const rawItems: unknown = body.items
    if (Array.isArray(rawItems)) {
      if (rawItems.length === 0)
        return NextResponse.json({ error: 'فهرست حضور خالی است' }, { status: 400 })
      if (rawItems.length > 200)
        return NextResponse.json({ error: 'حداکثر ۲۰۰ رکورد در هر درخواست' }, { status: 400 })
      const items = rawItems as AttendanceItem[]
      const sessionIds = [...new Set(items.map((i) => String(i.sessionId || '')))].filter(Boolean)
      // همهٔ جلسه‌ها باید متعلق به شاگردانِ همین استاد باشند (گارد P1)
      const sessions = await db.session.findMany({
        where: { id: { in: sessionIds } },
        select: { id: true, studentId: true },
      })
      const ownedIds = new Set<string>()
      for (const s of sessions) {
        try {
          await assertOwnedStudent(teacher, s.studentId)
          ownedIds.add(s.id)
        } catch { /* جلسهٔ استاد دیگر — رد می‌شود */ }
      }
      const updates: { sessionId: string; attendance: string; lateMin: number | null; attendanceNote: string | null }[] = []
      for (const it of items) {
        const sessionId = String(it.sessionId || '')
        if (!sessionId || !ownedIds.has(sessionId)) continue
        const attendance = String(it.attendance || '')
        if (!ATTENDANCE_STATUSES.includes(attendance as (typeof ATTENDANCE_STATUSES)[number])) continue
        const lateMin =
          attendance === 'late' && it.lateMin != null
            ? Math.max(0, Math.min(240, parseInt(String(it.lateMin), 10) || 0))
            : null
        updates.push({
          sessionId,
          attendance,
          lateMin,
          attendanceNote: it.attendanceNote ? String(it.attendanceNote).trim().slice(0, 500) : null,
        })
      }
      if (updates.length === 0)
        return NextResponse.json({ error: 'رکورد معتبری برای ثبت حضور پیدا نشد' }, { status: 400 })
      await db.$transaction(
        updates.map((u) =>
          db.session.update({
            where: { id: u.sessionId },
            data: { attendance: u.attendance, lateMin: u.lateMin, attendanceNote: u.attendanceNote },
          })
        )
      )
      try { clearAttendanceCache() } catch { /* بی‌اهمیت */ }
      return NextResponse.json({ ok: true, updated: updates.length })
    }

    // ——— مسیر تک‌ردیف (فرمت قدیمی) ———
    const { sessionId, status, lateMin, reason } = body as {
      sessionId: string
      status: ArrivalStatus
      lateMin?: number
      reason?: string
    }
    if (!sessionId || !status) {
      return NextResponse.json({ error: 'sessionId و status الزامی هستند' }, { status: 400 })
    }
    if (!validStatuses.includes(status)) {
      return NextResponse.json({ error: 'status نامعتبر است' }, { status: 400 })
    }
    // اپدیت فوق‌سنگین — POST بدون مالکیت/نقش بود: هر استادی (حتی فقط‌خواندن) می‌توانست
    // حضور جلسهٔ استاد دیگر را بازنویسکند؛ GET مالکیت را چک می‌کرد ولی POST نه
    const sess = await db.session.findUnique({ where: { id: String(sessionId) }, select: { studentId: true } })
    if (!sess) return NextResponse.json({ error: 'جلسه پیدا نشد' }, { status: 404 })
    await assertOwnedStudent(teacher, sess.studentId)
    const result = await setArrivalStatus(sessionId, status, lateMin, reason)
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }
    // اپدیت فوق‌سنگین — کش آمار حضور بعد از نوشتن دیگر کهنه نمی‌ماند
    try { clearAttendanceCache() } catch { /* بی‌اهمیت */ }
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
