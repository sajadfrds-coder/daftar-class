import { NextResponse } from 'next/server'
import { getAttendanceStats, setArrivalStatus, type ArrivalStatus } from '@/lib/attendance'

/**
 * مدیریت حضور و غیاب پیشرفته.
 * GET  /api/attendance?studentId=<id>        — آمار حضور شاگرد
 * POST /api/attendance { sessionId, status, lateMinutes?, reason? } — ثبت وضعیت حضور
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('studentId')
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
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { sessionId, status, lateMinutes, reason } = body as {
      sessionId: string
      status: ArrivalStatus
      lateMinutes?: number
      reason?: string
    }
    if (!sessionId || !status) {
      return NextResponse.json({ error: 'sessionId و status الزامی هستند' }, { status: 400 })
    }
    const validStatuses: ArrivalStatus[] = ['on_time', 'late', 'excused', 'absent']
    if (!validStatuses.includes(status)) {
      return NextResponse.json({ error: 'status نامعتبر است' }, { status: 400 })
    }
    const result = await setArrivalStatus(sessionId, status, lateMinutes, reason)
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
