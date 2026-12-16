import { db } from '@/lib/db'
import { formatJalali, faDigits } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  ماژول حضور و غیاب پیشرفته — attendance.ts
 * ————————————————————————————————————————————————
 *
 *  قابلیت‌ها:
 *   • ثبت وضعیت حضور هر جلسه (on_time | late | excused | absent)
 *   • محاسبهٔ نرخ حضور هر شاگرد
 *   • گزارش حضور کلاسی
 *   • تأخیر و غیبت موجه
 */

export type ArrivalStatus = 'on_time' | 'late' | 'excused' | 'absent'

export interface AttendanceStats {
  totalSessions: number
  held: number
  canceled: number
  makeup: number
  onTime: number
  late: number
  excusedAbsence: number
  unexcusedAbsence: number
  /** نرخ حضور: (held + makeup) / total * 100 */
  attendanceRate: number
  /** میانگین تأخیر (دقیقه) */
  avgLateMinutes: number
  /** آخرین ۵ جلسه */
  recentSessions: {
    id: string
    date: string
    topics: string
    status: string
    arrivalStatus: string | null
    lateMinutes: number | null
  }[]
}

export async function getAttendanceStats(
  studentId: string,
  from?: Date,
  to?: Date
): Promise<AttendanceStats> {
  const where: Record<string, unknown> = { studentId }
  if (from || to) {
    where.date = {}
    if (from) (where.date as Record<string, unknown>).gte = from
    if (to) (where.date as Record<string, unknown>).lte = to
  }

  const sessions = await db.session.findMany({
    where: where as never,
    orderBy: { date: 'desc' },
    select: {
      id: true,
      date: true,
      topics: true,
      status: true,
      arrivalStatus: true,
      lateMinutes: true,
      durationMin: true,
    },
  })

  const total = sessions.length
  const held = sessions.filter((s) => s.status === 'held').length
  const canceled = sessions.filter((s) => s.status === 'canceled').length
  const makeup = sessions.filter((s) => s.status === 'makeup').length

  const onTime = sessions.filter((s) => s.arrivalStatus === 'on_time').length
  const late = sessions.filter((s) => s.arrivalStatus === 'late').length
  const excusedAbsence = sessions.filter((s) => s.arrivalStatus === 'excused').length
  const unexcusedAbsence = sessions.filter((s) => s.arrivalStatus === 'absent').length

  const attended = held + makeup
  const attendanceRate = total > 0 ? Math.round((attended / total) * 100) : 0

  const lateSessions = sessions.filter((s) => s.arrivalStatus === 'late' && s.lateMinutes)
  const avgLateMinutes = lateSessions.length > 0
    ? Math.round(lateSessions.reduce((a, s) => a + (s.lateMinutes || 0), 0) / lateSessions.length)
    : 0

  const recentSessions = sessions.slice(0, 5).map((s) => ({
    id: s.id,
    date: s.date.toISOString(),
    topics: s.topics,
    status: s.status,
    arrivalStatus: s.arrivalStatus,
    lateMinutes: s.lateMinutes,
  }))

  return {
    totalSessions: total,
    held,
    canceled,
    makeup,
    onTime,
    late,
    excusedAbsence,
    unexcusedAbsence,
    attendanceRate,
    avgLateMinutes,
    recentSessions,
  }
}

export async function getAttendanceRate(studentId: string): Promise<number> {
  const stats = await getAttendanceStats(studentId)
  return stats.attendanceRate
}

export async function setArrivalStatus(
  sessionId: string,
  status: ArrivalStatus,
  lateMinutes?: number,
  reason?: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const session = await db.session.findUnique({ where: { id: sessionId } })
    if (!session) return { ok: false, error: 'جلسه پیدا نشد' }

    await db.session.update({
      where: { id: sessionId },
      data: {
        arrivalStatus: status,
        lateMinutes: status === 'late' ? (lateMinutes ?? session.lateMinutes) : null,
        absenceReason: status === 'excused' ? (reason ?? session.absenceReason) : null,
      },
    })
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'خطا' }
  }
}

export interface ClassAttendanceStats {
  groupId: string
  totalSessions: number
  totalAttendance: number
  attendanceRate: number
  lateCount: number
  excusedCount: number
  absentCount: number
}

export async function getClassAttendanceStats(studentIds: string[]): Promise<ClassAttendanceStats> {
  const sessions = await db.session.findMany({
    where: {
      studentId: { in: studentIds },
      status: { in: ['held', 'makeup'] },
    },
    select: { arrivalStatus: true, lateMinutes: true },
  })

  const total = sessions.length
  const onTime = sessions.filter((s) => s.arrivalStatus === 'on_time').length
  const late = sessions.filter((s) => s.arrivalStatus === 'late').length
  const excused = sessions.filter((s) => s.arrivalStatus === 'excused').length
  const absent = sessions.filter((s) => s.arrivalStatus === 'absent').length
  const noStatus = sessions.filter((s) => !s.arrivalStatus).length

  const attended = onTime + late + noStatus
  const attendanceRate = total > 0 ? Math.round((attended / total) * 100) : 0

  return {
    groupId: 'class',
    totalSessions: total,
    totalAttendance: attended,
    attendanceRate,
    lateCount: late,
    excusedCount: excused,
    absentCount: absent,
  }
}

export function arrivalStatusLabel(status: string | null): string {
  switch (status) {
    case 'on_time': return '✅ به‌موقع'
    case 'late': return '⏰ تأخیر'
    case 'excused': return '📋 غیبت موجه'
    case 'absent': return '❌ غیبت'
    default: return '— ثبت نشده'
  }
}
export type { AttendanceStatus, Session360DTO } from './attendance-shared'
export { ATTENDANCE_STATUSES, ATTENDANCE_LABELS, ATTENDANCE_COLORS } from './attendance-shared'
