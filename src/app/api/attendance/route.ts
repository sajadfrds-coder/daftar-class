import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, assertOwnedStudent, canWrite, errorResponse } from '@/lib/rbac'
import { db } from '@/lib/db'
import { getAttendanceStats, setArrivalStatus, clearAttendanceCache, type ArrivalStatus } from '@/lib/attendance'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * مدیریت حضور و غیاب پیشرفته.
 * GET  /api/attendance?studentId=<id>        — آمار حضور شاگرد
 * POST /api/attendance { sessionId, status, lateMin?, reason? } — ثبت وضعیت حضور
 */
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
    const { sessionId, status, lateMin, reason } = body as {
      sessionId: string
      status: ArrivalStatus
      lateMin?: number
      reason?: string
    }
    if (!sessionId || !status) {
      return NextResponse.json({ error: 'sessionId و status الزامی هستند' }, { status: 400 })
    }
    const validStatuses: ArrivalStatus[] = ['present', 'late', 'excused', 'absent']
    if (!validStatuses.includes(status)) {
      return NextResponse.json({ error: 'status نامعتبر است' }, { status: 400 })
    }
    // اپدیت فوق‌سنگین — POST بدون مالکیت/نقش بود: هر استادی (حتی فقط‌خواندن) می‌توانست
    // حضور جلسهٔ استاد دیگر را بازنویسکند؛ GET مالکیت را چک می‌کرد ولی POST نه
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    }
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
