import { teacherOnly, teacherContext, HttpError, errorResponse } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'

/**
 * GET /api/schedule?from=ISO&to=ISO — جلسات یک بازه (پیش‌فرض: هفتهٔ گذشته تا ۳ هفتهٔ بعد)
 * با فیلدهای حضور، استاد جایگزین و پیوند جبرانی — منبع دادهٔ نمای «برنامه هفتگی».
 */
export async function GET(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    const { searchParams } = new URL(request.url)
    const from = searchParams.get('from')
      ? new Date(String(searchParams.get('from')))
      : new Date(Date.now() - 7 * 24 * 3600 * 1000)
    const to = searchParams.get('to')
      ? new Date(String(searchParams.get('to')))
      : new Date(Date.now() + 21 * 24 * 3600 * 1000)
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || from >= to)
      throw new HttpError(400, 'بازهٔ تاریخ نامعتبر است')

    // دور ۴۲ — owner همهٔ شاگردها را می‌بیند؛ استادِ معمولی فقط شاگردانِ خودش
    const studentScope = teacher.role === 'owner' ? {} : { teacherId: teacher.id }
    const sessions = await db.session.findMany({
      where: { student: { ...studentScope, archived: false }, date: { gte: from, lt: to } },
      orderBy: { date: 'asc' },
      include: { student: { select: { name: true } } },
    })

    return NextResponse.json(
      {
        from: from.toISOString(),
        to: to.toISOString(),
        sessions: sessions.map((s) => ({
          id: s.id,
          studentId: s.studentId,
          studentName: s.student.name,
          date: s.date.toISOString(),
          durationMin: s.durationMin,
          topics: s.topics,
          notes: s.notes,
          status: s.status,
          createdAt: s.createdAt.toISOString(),
          confirmStatus: s.confirmStatus,
          confirmNote: s.confirmNote,
          attendance: s.attendance,
          lateMin: s.lateMin,
          attendanceNote: s.attendanceNote,
          substituteName: s.substituteName,
          makeupForId: s.makeupForId,
          groupId: s.groupId,
        })),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (e) {
    return errorResponse(e)
  }
}
