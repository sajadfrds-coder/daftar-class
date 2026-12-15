import { teacherOnly, teacherContext, canWrite, HttpError, errorResponse } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { ATTENDANCE_STATUSES } from '@/lib/attendance'
import { kickSync } from '@/lib/sync'

/**
 * حضور و غیاب پیشرفته — ثبت گروهی + خلاصهٔ نرخ حضور.
 *
 * POST { items: [{ sessionId, attendance, lateMin?, attendanceNote? }] }
 *   → ثبت دسته‌ای حضور (یک جلسه یا همهٔ اعضای یک کلاس گروهی با یک کلیک)
 * GET  ?from=ISO&to=ISO
 *   → نرخ حضور هر شاگرد در بازه (پیش‌فرض ۹۰ روز اخیر)
 */

interface AttendanceItem {
  sessionId: string
  attendance: string
  lateMin?: number | null
  attendanceNote?: string | null
}

export async function POST(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    const body = await request.json()
    const rawItems: unknown = body.items
    if (!Array.isArray(rawItems) || rawItems.length === 0)
      throw new HttpError(400, 'فهرست حضور خالی است')
    if (rawItems.length > 200) throw new HttpError(400, 'حداکثر ۲۰۰ رکورد در هر درخواست')

    const items = rawItems as AttendanceItem[]
    const sessionIds = [...new Set(items.map((i) => String(i.sessionId || '')))].filter(Boolean)

    // همهٔ جلسه‌ها باید متعلق به شاگردان همین استاد باشند
    const sessions = await db.session.findMany({
      where: { id: { in: sessionIds } },
      select: { id: true, studentId: true, student: { select: { teacherId: true, name: true } } },
    })
    const okIds = new Set(
      sessions
        .filter((s) => !s.student.teacherId || s.student.teacherId === teacher.id)
        .map((s) => s.id)
    )

    const updates: { sessionId: string; attendance: string; lateMin: number | null; attendanceNote: string | null }[] = []
    for (const it of items) {
      const sessionId = String(it.sessionId || '')
      if (!sessionId || !okIds.has(sessionId)) continue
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
    if (updates.length === 0) throw new HttpError(400, 'رکورد معتبری برای ثبت حضور پیدا نشد')

    await db.$transaction(
      updates.map((u) =>
        db.session.update({
          where: { id: u.sessionId },
          data: {
            attendance: u.attendance,
            lateMin: u.lateMin,
            attendanceNote: u.attendanceNote,
          },
        })
      )
    )

    void kickSync()
    return NextResponse.json({ ok: true, updated: updates.length })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function GET(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    const { searchParams } = new URL(request.url)
    const now = new Date()
    const from = searchParams.get('from')
      ? new Date(String(searchParams.get('from')))
      : new Date(now.getTime() - 90 * 24 * 3600 * 1000)
    const to = searchParams.get('to') ? new Date(String(searchParams.get('to'))) : now

    const students = await db.student.findMany({
      where: { archived: false, teacherId: teacher.id },
      select: { id: true, name: true, level: true },
    })
    const ids = students.map((s) => s.id)
    const sessions = ids.length
      ? await db.session.findMany({
          where: { studentId: { in: ids }, date: { gte: from, lte: to } },
          select: { studentId: true, status: true, attendance: true, lateMin: true, date: true },
        })
      : []

    const byStudent = new Map<
      string,
      { studentId: string; studentName: string; level: string | null; marked: number; present: number; late: number; absent: number; excused: number; lateMinutes: number; rate: number | null }
    >()
    for (const s of students) {
      byStudent.set(s.id, {
        studentId: s.id,
        studentName: s.name,
        level: s.level,
        marked: 0,
        present: 0,
        late: 0,
        absent: 0,
        excused: 0,
        lateMinutes: 0,
        rate: null,
      })
    }
    for (const sess of sessions) {
      const row = byStudent.get(sess.studentId)
      if (!row) continue
      if (sess.status === 'canceled') continue
      if (!sess.attendance) continue
      row.marked += 1
      if (sess.attendance === 'present') row.present += 1
      else if (sess.attendance === 'late') { row.late += 1; row.lateMinutes += sess.lateMin || 0 }
      else if (sess.attendance === 'absent') row.absent += 1
      else if (sess.attendance === 'excused') row.excused += 1
    }
    for (const row of byStudent.values()) {
      // حضور مؤثر = حاضر + تأخیر (تأخیر یعنی آمده است)
      row.rate = row.marked > 0 ? Math.round(((row.present + row.late) / row.marked) * 100) : null
    }

    return NextResponse.json({
      from: from.toISOString(),
      to: to.toISOString(),
      students: [...byStudent.values()].sort((a, b) => (a.rate ?? 999) - (b.rate ?? 999)),
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return errorResponse(e)
  }
}
