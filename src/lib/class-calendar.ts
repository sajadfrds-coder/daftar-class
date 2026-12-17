import { db } from '@/lib/db'
import { formatJalali, formatJalaliWithWeekday, faDigits, getJalaliParts, persianWeekdayIndex, persianWeekStart, getWeekdayName, jalaliToDate } from '@/lib/jalali'
import { tehranMidnight, tehranParts, tehranInstant } from '@/lib/tz'
import { logBotEvent } from '@/lib/bot-stats'

/**
 * ————————————————————————————————————————————————
 *  تقویم محتوایی کلاس‌ها — class-calendar.ts
 * ————————————————————————————————————————————————
 *
 *  قابلیت‌ها:
 *   ۱) نمایش تقویم روزانه/هفتگی/ماهانهٔ همهٔ کلاس‌ها در یک نمای یکپارچه
 *   ۲) ثبت یکجای چند جلسه برای یک یا چند شاگرد (bulk create)
 *   ۳) تیک برگزارشدن / لغو / جبرانی / غیبت برای هر جلسه
 *   ۴) ویرایش سریع وضعیت (toggle status)
 *   ۵) فیلتر بر اساس شاگرد / استاد / روز / وضعیت
 *   ۶) آمار روزانه (چند کلاس، چند برگزار، چند لغو)
 *   ۷) کپی برنامهٔ هفته (تکرار جلسات هفتهٔ جاری در هفتهٔ بعد)
 */

// ————————— انواع —————————

export type SessionStatus = 'held' | 'canceled' | 'makeup'
export type BulkAction = 'mark_held' | 'mark_canceled' | 'mark_makeup' | 'mark_absent' | 'delete'

export interface CalendarDay {
  date: string // ISO
  jalaliDate: string
  weekday: string
  sessions: {
    id: string
    studentId: string
    studentName: string
    level: string | null
    time: string // HH:MM
    durationMin: number
    topics: string
    status: SessionStatus
    attendance: string | null
    notes: string | null
  }[]
  stats: {
    total: number
    held: number
    canceled: number
    makeup: number
    pending: number // جلساتی که هنوز وضعیت ثبت نشده (held فرض می‌شود ولی تیک نخورده)
  }
}

export interface CalendarWeek {
  weekStart: string
  weekEnd: string
  jalaliWeekLabel: string
  days: CalendarDay[]
  totalSessions: number
  totalHeld: number
  totalCanceled: number
}

export interface CalendarMonth {
  monthLabel: string
  jalaliMonth: string
  jalaliYear: number
  weeks: CalendarWeek[]
  totalSessions: number
  totalHeld: number
  totalCanceled: number
  uniqueStudents: number
}

export interface BulkCreateInput {
  studentIds: string[]
  dates: string[] // ISO strings
  durationMin: number
  topics: string
  teacherId?: string | null
}

export interface BulkActionResult {
  updated: number
  failed: number
  errors: string[]
}

/**
 * اپدیت فوق‌سنگین — بینندهٔ تقویم: فیلترِ مالکیت جلسات در مسیر وب.
 * هم‌ارز assertOwnedStudent در rbac.ts:
 *  - owner همهٔ جلسات را می‌بیند؛
 *  - استادِ دیگر فقط جلساتِ شاگردهای خودش (+ شاگردهای بی‌استاد) را می‌بیند.
 * ربات تک‌استادی این پارامتر را نمی‌دهد (رفتار پیش‌فرض: بدون فیلتر).
 */
export type CalendarViewer = { id: string; role?: string | null }
// بر اساس rbac.assertOwnedStudent: owner همه؛ استادِ دیگر فقط شاگردهای خودش + بی‌استاد
function ownedStudentFilter(viewer?: CalendarViewer): { OR: { teacherId: string | null }[] } | undefined {
  if (!viewer || viewer.role === 'owner') return undefined
  return { OR: [{ teacherId: viewer.id }, { teacherId: null }] }
}

// ————————— توابع تقویم —————————

/**
 * تقویم روزانه: همهٔ جلسات یک روز.
 */
export async function getDayCalendar(date: Date, viewer?: CalendarViewer): Promise<CalendarDay> {
  // ادغام دور ۴۲ — مرزِ روز با «نیمه‌شبِ تهران» نه ساعتِ سرور (UTC): قبلاً
  // کلاس‌های ساعت ۰۰:۰۰–۰۳:۳۰ تهران به روزِ قبل می‌افتادند
  const dayStart = tehranMidnight(date)
  const dayEnd = tehranMidnight(new Date(dayStart.getTime() + 24 * 3600_000))
  const scope = ownedStudentFilter(viewer)

  const sessions = await db.session.findMany({
    where: { date: { gte: dayStart, lt: dayEnd }, ...(scope ? { student: scope } : {}) },
    include: { student: { select: { name: true, level: true } } },
    orderBy: { date: 'asc' },
  })

  return buildCalendarDay(dayStart, sessions)
}

/**
 * تقویم هفتگی: ۷ روز از تاریخ شروع.
 */
export async function getWeekCalendar(fromDate: Date = new Date(), viewer?: CalendarViewer): Promise<CalendarWeek> {
  // آپدیت بزرگ — شروعِ هفته با «نیمه‌شبِ تهران» (persianWeekStart) نه ساعتِ سرور؛
  // قبلاً setHours(0,0,0,0) روی UTC، کلاس‌های ۰۰:۰۰–۰۳:۳۰ تهران را به روزِ قبل می‌برد
  const weekStart = persianWeekStart(fromDate)

  const weekEnd = new Date(weekStart.getTime() + 7 * 24 * 3600_000)
  const scope = ownedStudentFilter(viewer)

  const sessions = await db.session.findMany({
    where: { date: { gte: weekStart, lt: weekEnd }, ...(scope ? { student: scope } : {}) },
    include: { student: { select: { name: true, level: true } } },
    orderBy: { date: 'asc' },
  })

  const days: CalendarDay[] = []
  let totalSessions = 0, totalHeld = 0, totalCanceled = 0

  for (let d = 0; d < 7; d++) {
    // هر مرزِ روز هم با نیمه‌شبِ تهران — نه +24h ثابتِ سرور
    const dayStart = tehranMidnight(new Date(weekStart.getTime() + d * 24 * 3600_000))
    const dayEnd = tehranMidnight(new Date(dayStart.getTime() + 24 * 3600_000))
    const daySessions = sessions.filter((s) => s.date >= dayStart && s.date < dayEnd)
    const day = buildCalendarDay(dayStart, daySessions)
    days.push(day)
    totalSessions += day.stats.total
    totalHeld += day.stats.held
    totalCanceled += day.stats.canceled
  }

  const jp = getJalaliParts(weekStart)
  return {
    weekStart: weekStart.toISOString(),
    weekEnd: weekEnd.toISOString(),
    jalaliWeekLabel: `${formatJalali(weekStart)} تا ${formatJalali(new Date(weekEnd.getTime() - 24 * 3600_000))}`,
    days,
    totalSessions,
    totalHeld,
    totalCanceled,
  }
}

/**
 * تقویم ماهانه: ۴-۵ هفته.
 */
export async function getMonthCalendar(fromDate: Date = new Date(), viewer?: CalendarViewer): Promise<CalendarMonth> {
  const jp = getJalaliParts(fromDate)
  // آپدیت بزرگ — اولِ ماه با مرزِ تهران؛ بعد یک‌بار به شنبهٔ هفته snap می‌شود.
  // قبلاً هر هفته دوباره snap می‌شد و تا ۶ روز هم‌پوشانی → جلساتِ دوبار‌شمارش‌شده
  const firstOfMonth = tehranMidnight(jalaliToDate(jp.jy, jp.jm, 1))
  const gridStart = persianWeekStart(firstOfMonth)

  // ادغام دور ۴۲ — تا آخرِ ماهِ شمسی پوشش می‌دهیم (حداکثر ۶ هفته)؛
  // قبلاً ۳۵ روزِ ثابت بود و آخرِ ماه‌های ۳۱ روزه افتاده می‌ماند
  const rangeEnd = tehranMidnight(jalaliToDate(jp.jy + (jp.jm === 12 ? 1 : 0), jp.jm === 12 ? 1 : jp.jm + 1, 1))
  const weeks: CalendarWeek[] = []
  let totalSessions = 0, totalHeld = 0, totalCanceled = 0
  const studentIds = new Set<string>()

  for (let w = 0; w < 6; w++) {
    // از شبکهٔ شنبه‌هم‌تراز، گام‌های ۷روزهٔ بدونِ هم‌پوشانی
    const weekStart = new Date(gridStart.getTime() + w * 7 * 24 * 3600_000)
    if (weekStart.getTime() >= rangeEnd.getTime() && weeks.length > 0) break
    const week = await getWeekCalendar(weekStart, viewer)
    weeks.push(week)
    totalSessions += week.totalSessions
    totalHeld += week.totalHeld
    totalCanceled += week.totalCanceled
    for (const day of week.days) {
      for (const s of day.sessions) {
        studentIds.add(s.studentId)
      }
    }
  }

  const monthNames = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند']

  return {
    // آپدیت بزرگ — برچسب ماه هم به وقتِ تهران (قبلاً ساعتِ سرور)
    monthLabel: (() => { const p = tehranParts(fromDate); return `${p.y}-${String(p.m).padStart(2, '0')}` })(),
    jalaliMonth: monthNames[jp.jm - 1] || `ماه ${jp.jm}`,
    jalaliYear: jp.jy,
    weeks,
    totalSessions,
    totalHeld,
    totalCanceled,
    uniqueStudents: studentIds.size,
  }
}

// ————————— ثبت یکجای جلسات —————————

/**
 * ثبت یکجای چند جلسه برای یک یا چند شاگرد.
 * مثال: ۳ شاگرد × ۵ تاریخ = ۱۵ جلسه
 */
export async function bulkCreateSessions(input: BulkCreateInput): Promise<{
  created: number
  errors: string[]
}> {
  if (!input.studentIds?.length || !input.dates?.length || input.durationMin <= 0 || input.durationMin > 480) {
    return { created: 0, errors: ['ورودی نامعتبر'] }
  }
  const errors: string[] = []
  let created = 0

  for (const studentId of input.studentIds) {
    const student = await db.student.findUnique({
      where: { id: studentId },
      select: { id: true, name: true, archived: true },
    })
    if (!student || student.archived) {
      errors.push(`شاگرد ${studentId} پیدا نشد یا بایگانی شده`)
      continue
    }

    for (const dateStr of input.dates) {
      const date = new Date(dateStr)
      if (isNaN(date.getTime())) {
        errors.push(`تاریخ نامعتبر: ${dateStr}`)
        continue
      }
      if (date.getTime() < Date.now() - 24 * 3600_000) {
        errors.push(`تاریخ گذشته: ${dateStr}`)
        continue
      }

      try {
        await db.session.create({
          data: {
            studentId,
            date,
            durationMin: input.durationMin,
            topics: input.topics,
            status: 'held',
          },
        })
        created++
      } catch (e) {
        errors.push(`خطای ثبت ${student.name} در ${dateStr}: ${e instanceof Error ? e.message : 'نامشخص'}`)
      }
    }
  }

  if (created > 0) {
    void logBotEvent({
      kind: 'info',
      title: `ثبت یکجا: ${faDigits(created)} جلسه برای ${faDigits(input.studentIds.length)} شاگرد`,
      detail: input.topics.slice(0, 80),
    })
  }

  return { created, errors }
}

// ————————— تیک و تغییر وضعیت —————————

/**
 * تغییر وضعیت یک جلسه (تیک برگزار/لغو/جبرانی).
 */
export async function setSessionStatus(
  sessionId: string,
  status: SessionStatus
): Promise<{ ok: boolean; error?: string }> {
  if (!sessionId) return { ok: false, error: 'sessionId الزامی است' }
  try {
    const session = await db.session.findUnique({ where: { id: sessionId } })
    if (!session) return { ok: false, error: 'جلسه پیدا نشد' }

    await db.session.update({
      where: { id: sessionId },
      data: { status },
    })

    void logBotEvent({
      kind: 'info',
      title: `وضعیت جلسه تغییر کرد: ${status}`,
      detail: sessionId,
    })

    // ممیزی
    try {
      const { auditLog } = await import('./core')
      await auditLog({ action: 'set_session_status', entity: 'session', entityId: sessionId, detail: status })
    } catch { }

    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'خطا' }
  }
}

/**
 * عملیات یکجا روی چند جلسه.
 * مثلاً: علامت‌گذاری همهٔ جلسات امروز به‌عنوان «برگزار».
 */
export async function bulkAction(
  sessionIds: string[],
  action: BulkAction
): Promise<BulkActionResult> {
  if (!sessionIds?.length || sessionIds.length > 100) return { updated: 0, failed: 0, errors: ['حداکثر ۱۰۰'] }
  let updated = 0
  let failed = 0
  const errors: string[] = []

  for (const id of sessionIds) {
    try {
      if (action === 'delete') {
        // اپدیت فوق‌سنگین — .catch(() => {}) قبلاً حذفِ شکست‌خورده را می‌بلعید و در
        // updated می‌شمرد؛ حالا خطا به catch بیرونی می‌رسد و failed++ می‌شود
        await db.session.delete({ where: { id } })
      } else if (action === 'mark_held') {
        await db.session.update({ where: { id }, data: { status: 'held' } })
      } else if (action === 'mark_canceled') {
        await db.session.update({ where: { id }, data: { status: 'canceled' } })
      } else if (action === 'mark_makeup') {
        await db.session.update({ where: { id }, data: { status: 'makeup' } })
      } else if (action === 'mark_absent') {
        // مراحل دیتا: ستونِ حضورِ اسکیما attendance است (present|late|absent|excused) —
        // کدِ PR از arrivalStatus استفاده می‌کرد که در اسکیما وجود ندارد
        // اپدیت فوق‌سنگین — غیبت دیگر جلسه را «لغوشده» نمی‌کند: قبلاً status:'canceled'
        // می‌شد و آمار حضور آن غیبت را کلاً حذف می‌کرد + ساعت قابل‌صورتحساب می‌مرد
        await db.session.update({ where: { id }, data: { attendance: 'absent' } })
      }
      updated++
    } catch (e) {
      failed++
      errors.push(`${id}: ${e instanceof Error ? e.message : 'خطا'}`)
    }
  }

  if (updated > 0) {
    void logBotEvent({
      kind: 'info',
      title: `عملیات یکجا: ${action} روی ${faDigits(updated)} جلسه`,
    })
  }

  return { updated, failed, errors }
}

/**
 * علامت‌گذاری همهٔ جلسات یک روز به‌عنوان «برگزار».
 */
export async function markDayAsHeld(date: Date, viewer?: CalendarViewer): Promise<BulkActionResult> {
  const dayStart = tehranMidnight(date)
  const dayEnd = tehranMidnight(new Date(dayStart.getTime() + 24 * 3600_000))
  const scope = ownedStudentFilter(viewer)

  const sessions = await db.session.findMany({
    where: { date: { gte: dayStart, lt: dayEnd }, status: { not: 'canceled' }, ...(scope ? { student: scope } : {}) },
    select: { id: true },
  })

  return bulkAction(sessions.map((s) => s.id), 'mark_held')
}

/**
 * کپی برنامهٔ هفته: تمام جلسات هفتهٔ جاری در هفتهٔ بعد تکرار می‌شوند.
 */
export async function copyWeekSchedule(fromDate: Date = new Date(), viewer?: CalendarViewer): Promise<{
  created: number
  errors: string[]
}> {
  // اپدیت فوق‌سنگین — کپی هفته هم مالکیت‌سنجی شد: قبلاً استادِ دیگر می‌توانست
  // «کپی هفته» بزند و جلساتِ شاگردهای استادِ دیگر برایش کپی شود
  const week = await getWeekCalendar(fromDate, viewer)
  const errors: string[] = []
  let created = 0

  for (const day of week.days) {
    for (const s of day.sessions) {
      if (s.status === 'canceled') continue // لغو‌شده‌ها کپی نمی‌شوند

      // زمانِ اصلی از day.date + time (HH:MM) بازسازی می‌شود — ردیفِ تقویمِ date خام ندارد
      const [hh, mm] = s.time.split(':').map((v) => parseInt(v, 10))
      const dparts = tehranParts(new Date(day.date))
      const originalDate = tehranInstant(dparts.y, dparts.m, dparts.d, Number.isFinite(hh) ? hh : 0, Number.isFinite(mm) ? mm : 0, 0)
      const newDate = new Date(originalDate.getTime() + 7 * 24 * 3600_000)

      try {
        await db.session.create({
          data: {
            studentId: s.studentId,
            date: newDate,
            durationMin: s.durationMin,
            topics: s.topics,
            status: 'held',
          },
        })
        created++
      } catch (e) {
        errors.push(`خطای کپی ${s.studentName} در ${formatJalali(newDate)}: ${e instanceof Error ? e.message : 'نامشخص'}`)
      }
    }
  }

  if (created > 0) {
    void logBotEvent({
      kind: 'info',
      title: `کپی برنامهٔ هفته: ${faDigits(created)} جلسه`,
    })
  }

  return { created, errors }
}

// ————————— کمک‌توابع —————————

function buildCalendarDay(dayStart: Date, sessions: any[]): CalendarDay {
  const jp = getJalaliParts(dayStart)
  const daySessions = sessions.map((s) => ({
    id: s.id,
    studentId: s.studentId,
    studentName: s.student?.name || 'نامشخص',
    level: s.student?.level || null,
    // ساعت به وقتِ تهران — ساعتِ سرور (UTC) قبلاً زمان‌ها را ۳:۳۰ جابه‌جا نشان می‌داد
    time: (() => {
      const tp = tehranParts(s.date)
      return `${String(tp.h).padStart(2, '0')}:${String(tp.min).padStart(2, '0')}`
    })(),
    durationMin: s.durationMin,
    topics: s.topics,
    status: s.status as SessionStatus,
    attendance: (s.attendance as string) || null,
    notes: s.notes || null,
  }))

  const held = daySessions.filter((s) => s.status === 'held').length
  const canceled = daySessions.filter((s) => s.status === 'canceled').length
  const makeup = daySessions.filter((s) => s.status === 'makeup').length

  return {
    date: dayStart.toISOString(),
    jalaliDate: formatJalaliWithWeekday(dayStart),
    weekday: getWeekdayName(dayStart),
    sessions: daySessions,
    stats: {
      total: daySessions.length,
      held,
      canceled,
      makeup,
      pending: 0, // همهٔ heldها به‌عنوان برگزار ثبت شده‌اند
    },
  }
}

/**
 * فرمت تقویم هفتگی برای تلگرام.
 */
export function formatWeekCalendarHtml(week: CalendarWeek): string {
  const lines = [`📅 <b>برنامهٔ هفته</b> — ${week.jalaliWeekLabel}`, '']

  for (const day of week.days) {
    if (day.sessions.length === 0) continue

    const statusIcons: string[] = []
    if (day.stats.held > 0) statusIcons.push(`✅ ${faDigits(day.stats.held)}`)
    if (day.stats.canceled > 0) statusIcons.push(`❌ ${faDigits(day.stats.canceled)}`)
    if (day.stats.makeup > 0) statusIcons.push(`🔄 ${faDigits(day.stats.makeup)}`)

    lines.push(`<b>${day.jalaliDate}</b> (${faDigits(day.sessions.length)} کلاس${statusIcons.length ? ' — ' + statusIcons.join(' ') : ''})`)

    for (const s of day.sessions) {
      const icon = s.status === 'held' ? '✅' : s.status === 'canceled' ? '❌' : '🔄'
      lines.push(`  ${icon} ${s.time} — ${s.studentName} (${faDigits(s.durationMin)}د) ${s.topics ? '· ' + s.topics.slice(0, 30) : ''}`)
    }
    lines.push('')
  }

  lines.push(`<b>جمع:</b> ${faDigits(week.totalSessions)} کلاس — ✅ ${faDigits(week.totalHeld)} | ❌ ${faDigits(week.totalCanceled)}`)

  return lines.join('\n')
}

/**
 * فرمت تقویم روزانه برای تلگرام.
 */
export function formatDayCalendarHtml(day: CalendarDay): string {
  const lines = [`📅 <b>${day.jalaliDate}</b>`, '']

  if (day.sessions.length === 0) {
    lines.push('کلاسی در این روز نیست 🌴')
    return lines.join('\n')
  }

  for (const s of day.sessions) {
    const icon = s.status === 'held' ? '✅' : s.status === 'canceled' ? '❌' : '🔄'
    const arrival = s.attendance === 'present' ? ' · حاضر' :
      s.attendance === 'late' ? ' · تأخیر' :
      s.attendance === 'excused' ? ' · غیبت موجه' :
      s.attendance === 'absent' ? ' · غیبت' : ''
    lines.push(`${icon} <b>${s.time}</b> — ${s.studentName} (${faDigits(s.durationMin)}د)${arrival}`)
    if (s.topics) lines.push(`   📝 ${s.topics.slice(0, 50)}`)
  }

  lines.push('', `<b>جمع:</b> ${faDigits(day.stats.total)} کلاس — ✅ ${faDigits(day.stats.held)} | ❌ ${faDigits(day.stats.canceled)} | 🔄 ${faDigits(day.stats.makeup)}`)

  return lines.join('\n')
}
