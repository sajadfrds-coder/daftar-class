import { db } from '@/lib/db'
import { formatJalaliWithWeekday, faDigits } from '@/lib/jalali'
import { tehranInstant, tehranParts, tehranWallHourCandidates } from '@/lib/tz'

/**
 * ————————————————————————————————————————————————
 *  تشخیص تداخل زمانی کلاس‌ها — schedule-conflicts.ts
 * ————————————————————————————————————————————————
 *
 *  قابلیت‌ها:
 *   • بررسی تداخل زمانی قبل از ثبت جلسه جدید
 *   • اسکن همهٔ جلسات یک روز برای تداخل
 *   • هشدار تداخل استاد (یک استاد دو کلاس هم‌زمان)
 *   • هشدار تداخل شاگرد (یک شاگرد دو کلاس هم‌زمان)
 *   • پیشنهاد زمان جایگزین
 */

export interface ConflictResult {
  hasConflict: boolean
  conflicts: {
    type: 'teacher' | 'student' | 'room'
    sessionId: string
    studentName: string
    teacherId: string | null
    date: string
    durationMin: number
    topics: string
    overlapMinutes: number
  }[]
}

/**
 * بررسی تداخل یک جلسهٔ احتمالی با جلسات موجود.
 *
 * @param studentId شناسهٔ شاگرد
 * @param date تاریخ و ساعت جلسهٔ جدید
 * @param durationMin مدت جلسه (دقیقه)
 * @param excludeSessionId شناسهٔ جلسه‌ای که باید نادیده گرفته شود (برای ویرایش)
 * @param teacherId شناسهٔ استاد (برای بررسی تداخل استاد)
 */
export async function checkSessionConflict(
  studentId: string,
  date: Date,
  durationMin: number,
  excludeSessionId?: string,
  teacherId?: string | null
): Promise<ConflictResult> {
  const newStart = date.getTime()
  const newEnd = newStart + durationMin * 60_000

  // بازهٔ جست‌وجو: ±۱ روز حول تاریخ جلسه (برای احتیاط در تغییر منطقهٔ زمانی)
  const dayBefore = new Date(newStart - 24 * 3600_000)
  const dayAfter = new Date(newEnd + 24 * 3600_000)

  // اعتبارسنجی
  if (!studentId || isNaN(date.getTime()) || durationMin <= 0 || durationMin > 480) {
    return { hasConflict: false, conflicts: [] }
  }

  const where: Record<string, unknown> = {
    status: { not: 'canceled' },
    date: { gte: dayBefore, lte: dayAfter },
  }

  // شاگرد یا استاد مشترک
  const conditions: Record<string, unknown>[] = [{ studentId }]
  if (teacherId) {
    // جلسات شاگردهایی که استادشان همان است
    conditions.push({ student: { teacherId } })
  }
  where.OR = conditions

  if (excludeSessionId) {
    where.id = { not: excludeSessionId }
  }

  const sessions = await db.session.findMany({
    where: where as never,
    include: { student: { select: { name: true, teacherId: true } } },
    orderBy: { date: 'asc' },
  })

  const conflicts: ConflictResult['conflicts'] = []

  for (const s of sessions) {
    const sStart = s.date.getTime()
    const sEnd = sStart + s.durationMin * 60_000

    // محاسبهٔ هم‌پوشانی
    const overlapStart = Math.max(newStart, sStart)
    const overlapEnd = Math.min(newEnd, sEnd)
    const overlapMs = overlapEnd - overlapStart

    if (overlapMs > 0) {
      const overlapMinutes = Math.round(overlapMs / 60_000)

      // تعیین نوع تداخل
      const isSameStudent = s.studentId === studentId
      const isSameTeacher = teacherId && s.student.teacherId === teacherId

      conflicts.push({
        type: isSameStudent ? 'student' : isSameTeacher ? 'teacher' : 'room',
        sessionId: s.id,
        studentName: s.student.name,
        teacherId: s.student.teacherId,
        date: s.date.toISOString(),
        durationMin: s.durationMin,
        topics: s.topics,
        overlapMinutes,
      })
    }
  }

  return {
    hasConflict: conflicts.length > 0,
    conflicts,
  }
}

/**
 * اسکن همهٔ جلسات یک روز برای تداخل‌های احتمالی.
 * برای گزارش روزانه یا هفتگی.
 */
export async function scanDayConflicts(date: Date): Promise<ConflictResult> {
  // دور ۷۵ (جاروبِ setHours) — پنجرهٔ روز از نیمه‌شبِ دیوارِ تهران؛ روی
  // سرورِ UTC جلساتِ ۰۰:۰۰–۰۳:۳۰ تهران در «روزِ قبلِ محلی» اسکن می‌شدند.
  const p = tehranParts(date)
  const dayStart = tehranInstant(p.y, p.m, p.d)
  const dayEnd = tehranInstant(p.y, p.m, p.d + 1)

  const sessions = await db.session.findMany({
    where: {
      status: { not: 'canceled' },
      date: { gte: dayStart, lt: dayEnd },
    },
    include: { student: { select: { name: true, teacherId: true } } },
    orderBy: { date: 'asc' },
  })

  const conflicts: ConflictResult['conflicts'] = []

  for (let i = 0; i < sessions.length; i++) {
    for (let j = i + 1; j < sessions.length; j++) {
      const a = sessions[i]
      const b = sessions[j]
      const aStart = a.date.getTime()
      const aEnd = aStart + a.durationMin * 60_000
      const bStart = b.date.getTime()
      const bEnd = bStart + b.durationMin * 60_000

      const overlapStart = Math.max(aStart, bStart)
      const overlapEnd = Math.min(aEnd, bEnd)
      const overlapMs = overlapEnd - overlapStart

      if (overlapMs > 0) {
        const overlapMinutes = Math.round(overlapMs / 60_000)
        const isSameStudent = a.studentId === b.studentId
        const isSameTeacher = a.student.teacherId && a.student.teacherId === b.student.teacherId

        if (isSameStudent || isSameTeacher) {
          conflicts.push({
            type: isSameStudent ? 'student' : 'teacher',
            sessionId: b.id,
            studentName: b.student.name,
            teacherId: b.student.teacherId,
            date: b.date.toISOString(),
            durationMin: b.durationMin,
            topics: b.topics,
            overlapMinutes,
          })
        }
      }
    }
  }

  return { hasConflict: conflicts.length > 0, conflicts }
}

/**
 * اسکن جلسات هفتهٔ جاری برای تداخل.
 */
export async function scanWeekConflicts(fromDate: Date = new Date()): Promise<ConflictResult> {
  const allConflicts: ConflictResult['conflicts'] = []

  for (let d = 0; d < 7; d++) {
    const day = new Date(fromDate.getTime() + d * 24 * 3600_000)
    const result = await scanDayConflicts(day)
    allConflicts.push(...result.conflicts)
  }

  // دور ۷۷ (جاروبِ کُدِ مرده) — weekEnd ساخته می‌شد ولی هیچ‌وقت استفاده نمی‌شد
  // و با «void weekEnd» خاموش شده بود (الگوی دور ۶۲)؛ هر دو خط حذف شدند.
  return { hasConflict: allConflicts.length > 0, conflicts: allConflicts }
}

/**
 * پیشنهاد زمان‌های جایگزین بدون تداخل برای یک جلسه.
 * زمان‌های پیشنهادی: ±۳ روز از تاریخ اصلی، ساعت‌های دیوارِ تهران
 * {۹، ۱۱، ۱۴، ۱۶، ۱۸، ۲۰} — مرجعِ واحد: SESSION_WALL_HOUR_CANDIDATES در tz (دور ۷۶).
 */
export async function suggestAlternativeTimes(
  studentId: string,
  originalDate: Date,
  durationMin: number,
  teacherId?: string | null
): Promise<Date[]> {
  const suggestions: Date[] = []
  const now = new Date()

  // بررسی ±۳ روز، حداکثر ۶ ساعتِ پیشنهادی در روز — کاندیدهای آینده از مرجعِ tz
  for (let dayOffset = -3; dayOffset <= 3; dayOffset++) {
    if (dayOffset === 0) continue // روز اصلی را رد کن

    const day = new Date(originalDate.getTime() + dayOffset * 24 * 3600_000)
    if (day.getTime() < now.getTime() - 3600_000) continue // گذشته را رد کن

    // دور ۷۶ — کاندیدهای ساعتِ دیوارِ تهران از مرجعِ واحد (فقطِ آیندهها)
    for (const candidate of tehranWallHourCandidates(day, now)) {
      const conflict = await checkSessionConflict(
        studentId, candidate, durationMin, undefined, teacherId
      )
      if (!conflict.hasConflict) {
        suggestions.push(candidate)
        if (suggestions.length >= 10) return suggestions // حداکثر ۱۰ پیشنهاد
      }
    }
  }

  return suggestions
}

/**
 * متن فارسی هشدار تداخل برای نمایش به استاد.
 */
export function formatConflictWarning(result: ConflictResult): string {
  if (!result.hasConflict) return ''

  const lines = ['⚠️ <b>تداخل زمانی شناسایی شد!</b>', '']
  for (const c of result.conflicts) {
    const typeLabel = c.type === 'student' ? 'شاگرد' : c.type === 'teacher' ? 'استاد' : 'سالن'
    lines.push(
      `• ${typeLabel}: ${c.studentName}`,
      `  زمان: ${formatJalaliWithWeekday(new Date(c.date))}`,
      `  تداخل: ${faDigits(c.overlapMinutes)} دقیقه`,
      `  موضوع: ${c.topics.slice(0, 50)}`,
      ''
    )
  }
  return lines.join('\n')
}
