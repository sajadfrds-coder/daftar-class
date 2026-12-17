import { db } from '@/lib/db'
import { formatJalali, faDigits } from '@/lib/jalali'

// ————————— کش درون‌حافظه‌ای برای آمار حضور (۵ دقیقه) —————————
const attendanceCache = new Map<string, { data: unknown; expiresAt: number }>()
const CACHE_TTL_MS = 5 * 60_000

function getCached<T>(key: string): T | null {
  const hit = attendanceCache.get(key)
  if (hit && hit.expiresAt > Date.now()) return hit.data as T
  return null
}

function setCached(key: string, data: unknown): void {
  attendanceCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS })
  if (attendanceCache.size > 100) {
    for (const [k, v] of attendanceCache) {
      if (v.expiresAt < Date.now()) attendanceCache.delete(k)
    }
  }
}

export function clearAttendanceCache(): void {
  attendanceCache.clear()
}
import type { ArrivalStatus } from './attendance-shared'

/**
 * ————————————————————————————————————————————————
 *  ماژول حضور و غیاب پیشرفته — attendance.ts
 * ————————————————————————————————————————————————
 *
 *  قابلیت‌ها:
 *   • ثبت وضعیت حضور هر جلسه (present | late | excused | absent)
 *   • محاسبهٔ نرخ حضور هر شاگرد
 *   • گزارش حضور کلاسی
 *   • تأخیر و غیبت موجه
 */

export type {
  AttendanceStatus,
  ArrivalStatus,
  Session360DTO,
} from './attendance-shared'
export { ATTENDANCE_STATUSES, ATTENDANCE_LABELS, ATTENDANCE_COLORS } from './attendance-shared'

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
    attendance: string | null
    lateMin: number | null
  }[]
}

export async function getAttendanceStats(
  studentId: string,
  from?: Date,
  to?: Date
): Promise<AttendanceStats> {
  // اعتبارسنجی ورودی
  if (!studentId || typeof studentId !== 'string') {
    return {
      totalSessions: 0, held: 0, canceled: 0, makeup: 0,
      onTime: 0, late: 0, excusedAbsence: 0, unexcusedAbsence: 0,
      attendanceRate: 0, avgLateMinutes: 0, recentSessions: [],
    }
  }

  // کش
  const cacheKey = `stats:${studentId}:${from?.getTime() || 0}:${to?.getTime() || 0}`
  const cached = getCached<AttendanceStats>(cacheKey)
  if (cached) return cached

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
      attendance: true,
      lateMin: true,
      durationMin: true,
    },
  })

  const total = sessions.length
  const held = sessions.filter((s) => s.status === 'held').length
  const canceled = sessions.filter((s) => s.status === 'canceled').length
  const makeup = sessions.filter((s) => s.status === 'makeup').length

  const onTime = sessions.filter((s) => s.attendance === 'present').length
  const late = sessions.filter((s) => s.attendance === 'late').length
  const excusedAbsence = sessions.filter((s) => s.attendance === 'excused').length
  const unexcusedAbsence = sessions.filter((s) => s.attendance === 'absent').length

  // اپدیت فوق‌سنگین — نرخ حضور از «مارک‌ها» حساب می‌شود نه وضعیت جلسه:
  // قبلاً attended = held+makeup یعنی جلسهٔ آیندهٔ رزروشده هم «حاضر» می‌شد، جلسهٔ لغو
  // در مخرج می‌ماند و مارکِ absent نادیده گرفته می‌شد (نرخ همیشه ~۱۰۰)
  const marked = onTime + late + excusedAbsence + unexcusedAbsence
  const attended = onTime + late
  const attendanceRate = marked > 0 ? Math.round((attended / marked) * 100) : 0

  const lateSessions = sessions.filter((s) => s.attendance === 'late' && s.lateMin)
  const avgLateMinutes = lateSessions.length > 0
    ? Math.round(lateSessions.reduce((a, s) => a + (s.lateMin || 0), 0) / lateSessions.length)
    : 0

  const recentSessions = sessions.slice(0, 5).map((s) => ({
    id: s.id,
    date: s.date.toISOString(),
    topics: s.topics,
    status: s.status,
    attendance: s.attendance,
    lateMin: s.lateMin,
  }))

  const result: AttendanceStats = {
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

  setCached(cacheKey, result)
  return result
}

export async function getAttendanceRate(studentId: string): Promise<number> {
  const stats = await getAttendanceStats(studentId)
  return stats.attendanceRate
}

export async function setArrivalStatus(
  sessionId: string,
  status: ArrivalStatus,
  lateMin?: number,
  reason?: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const session = await db.session.findUnique({ where: { id: sessionId } })
    if (!session) return { ok: false, error: 'جلسه پیدا نشد' }

    await db.session.update({
      where: { id: sessionId },
      data: {
        attendance: status,
        lateMin: status === 'late' ? (lateMin ?? session.lateMin) : null,
        attendanceNote: status === 'excused' ? (reason ?? session.attendanceNote) : null,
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
    select: { attendance: true, lateMin: true },
  })

  const total = sessions.length
  const onTime = sessions.filter((s) => s.attendance === 'present').length
  const late = sessions.filter((s) => s.attendance === 'late').length
  const excused = sessions.filter((s) => s.attendance === 'excused').length
  const absent = sessions.filter((s) => s.attendance === 'absent').length
  const noStatus = sessions.filter((s) => !s.attendance).length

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

export function attendanceLabel(status: string | null): string {
  switch (status) {
    case 'present': return '✅ به‌موقع'
    case 'late': return '⏰ تأخیر'
    case 'excused': return '📋 غیبت موجه'
    case 'absent': return '❌ غیبت'
    default: return '— ثبت نشده'
  }
}

// نامِ قدیمیِ همین تابع — bot-dashboard به آن وارد می‌شود
export const arrivalStatusLabel = attendanceLabel
