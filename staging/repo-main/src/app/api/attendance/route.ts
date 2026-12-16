import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { getAttendanceStats, setArrivalStatus, type ArrivalStatus } from '@/lib/attendance'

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
    const body = await request.json()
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
    const result = await setArrivalStatus(sessionId, status, lateMin, reason)
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
