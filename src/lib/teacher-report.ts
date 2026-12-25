import { db } from '@/lib/db'
import { formatJalali, formatJalaliWithWeekday, faDigits } from '@/lib/jalali'
import { tehranInstant, tehranParts } from '@/lib/tz'

// کشِ ۵ دقیقه‌ای گزارشِ استاد — دادهٔ گزارش تغییرات لحظه‌ای ندارد.
// اپدیت فوق‌سنگین — کش «برای هر استاد» جدا است: قبلاً تک‌تونِ بی‌کلید بود و
// گزارشِ اولین فراخوان (نام‌ها/مالی/شاگردهای در خطر) به هر استاد دیگری سرو می‌شد
const teacherReportCache = new Map<string, { data: TeacherReport; expiresAt: number }>()

/**
 * دور ۶۶ (مرحلهٔ ۲۵ نقشهٔ ۱۰۰) — نرخ حضورِ شاگردها «دسته‌ای»: قبلاً
 * attendanceStatsFor به‌ازای هر شاگرد یک findMany می‌زد (در topStudents و
 * atRiskStudents یعنی ۲N پرس‌وجو)؛ حالا یک پرس‌وجوی واحدِ مرتب نزولی +
 * بازتولیدِ همان منطقِ قدیم در حافظه: ۱۰ جلسهٔ اخیرِ held/makeup، شمارشِ فقط
 * غیبت‌های «ثبت‌شده»؛ بی‌ثبتی = نرخ ۱۰۰ (هنوز غیبتی ثبت نشده).
 */
async function attendanceStatsBatch(ids: string[]): Promise<Map<string, number>> {
  const rates = new Map<string, number>()
  if (!ids.length) return rates
  const rows = await db.session.findMany({
    where: { studentId: { in: ids }, status: { in: ['held', 'makeup'] }, date: { lt: new Date() } },
    select: { studentId: true, attendance: true },
    orderBy: { date: 'desc' },
  }).catch(() => [])
  const seen = new Map<string, number>()
  const recorded = new Map<string, { total: number; attended: number }>()
  for (const r of rows) {
    const n = (seen.get(r.studentId) || 0) + 1
    seen.set(r.studentId, n)
    if (n > 10) continue // همان take: 10 قدیم
    if (r.attendance == null) continue // غیبتِ ثبت‌نشده شمرده نمی‌شود
    const cur = recorded.get(r.studentId) || { total: 0, attended: 0 }
    cur.total++
    if (r.attendance === 'present' || r.attendance === 'late') cur.attended++
    recorded.set(r.studentId, cur)
  }
  for (const id of ids) {
    const r = recorded.get(id)
    rates.set(id, r && r.total > 0 ? Math.round((r.attended / r.total) * 100) : 100)
  }
  return rates
}

/**
 * ————————————————————————————————————————————————
 *  گزارش عملکرد استاد — teacher-report.ts
 * ————————————————————————————————————————————————
 *
 *  قابلیت‌ها:
 *   • ساعات تدریس (مجموع، این ماه، این هفته)
 *   • تعداد جلسات برگزارشده/لغو/جبرانی
 *   • تعداد شاگردهای فعال
 *   • میانگین نظرسنجی جلسات
 *   • تکالیف بررسی‌شده
 *   • تحویل‌های بی‌بازبینی
 *   • گزارش مالی (درآمد، بدهی کل)
 *   • رتبه‌بندی شاگردها بر اساس فعالیت
 */

export interface TeacherReport {
  // آمار کلی
  summary: {
    activeStudents: number
    totalSessionsAllTime: number
    totalSessionsThisMonth: number
    totalSessionsThisWeek: number
    totalTeachingMinutes: number
    teachingMinutesThisMonth: number
    teachingMinutesThisWeek: number
    canceledCount: number
    makeupCount: number
  }
  // نظرسنجی
  feedback: {
    totalRatings: number
    averageRating: number | null
    ratingDistribution: { 1: number; 2: number; 3: number; 4: number; 5: number }
  }
  // تکالیف
  tasks: {
    totalCreated: number
    totalChecked: number
    uncheckedSubmissions: number
    overdueTasks: number
  }
  // مالی
  finance: {
    monthIncome: number
    totalDebt: number
    activePackages: number
  } | null
  // شاگردهای برتر
  topStudents: {
    id: string
    name: string
    xp: number
    sessionCount: number
    taskCompletionRate: number
    attendanceRate: number
  }[]
  // شاگردهای نیازمند توجه
  atRiskStudents: {
    id: string
    name: string
    reason: string
    overdueCount: number
    absenceRate: number
    lastSessionDate: string | null
  }[]
}

export async function getTeacherReport(teacherId?: string | null): Promise<TeacherReport> {
  const cacheKey = String(teacherId || 'all')
  const hit = teacherReportCache.get(cacheKey)
  if (hit && hit.expiresAt > Date.now()) return hit.data
  const now = new Date()
  // دور ۷۲ — مرزهای ماه/هفته روی دیوارِ تهران: قبلاً از اجزای محلیِ پروسه ساخته می‌شد که
  // در سرورِ UTC نیمه‌شبِ ماه را ۳:۳۰ می‌لغزاند و آستانهٔ هفته را در ساعت‌های ۰۰:۰۰–۰۳:۳۰
  // تهران یک روز می‌برد. رفتار-حافظ در TZ=تهران — قفلِ هم‌ارزی در تستِ دور ۷۲.
  const tp = tehranParts(now)
  const monthStart = tehranInstant(tp.y, tp.m, 1)
  // آستانهٔ هفتهٔ یکشنبه‌شروعِ همیشه‌قبل — فقط منبعِ روزِ هفته به دیوارِ تهران رفت
  const weekStart = tehranInstant(tp.y, tp.m, tp.d - tp.weekday)

  // ——— آمار کلی ———
  const studentWhere = teacherId
    ? { archived: false, teacherId }
    : { archived: false }

  const [activeStudents, allSessions, monthSessions, weekSessions] = await Promise.all([
    db.student.count({ where: studentWhere as never }),
    db.session.findMany({
      where: { student: studentWhere as never },
      select: { status: true, durationMin: true, date: true },
    }),
    db.session.findMany({
      where: { student: studentWhere as never, date: { gte: monthStart } },
      select: { status: true, durationMin: true, date: true },
    }),
    db.session.findMany({
      where: { student: studentWhere as never, date: { gte: weekStart } },
      select: { status: true, durationMin: true, date: true },
    }),
  ])

  const totalTeachingMinutes = allSessions
    .filter((s) => s.status === 'held' || s.status === 'makeup')
    .reduce((a, s) => a + s.durationMin, 0)
  const teachingMinutesThisMonth = monthSessions
    .filter((s) => s.status === 'held' || s.status === 'makeup')
    .reduce((a, s) => a + s.durationMin, 0)
  const teachingMinutesThisWeek = weekSessions
    .filter((s) => s.status === 'held' || s.status === 'makeup')
    .reduce((a, s) => a + s.durationMin, 0)

  const canceledCount = allSessions.filter((s) => s.status === 'canceled').length
  const makeupCount = allSessions.filter((s) => s.status === 'makeup').length

  // ——— نظرسنجی ———
  const feedbacks = await db.sessionFeedback.findMany({
    where: { session: { student: studentWhere as never } },
    select: { rating: true },
  })
  const totalRatings = feedbacks.length
  const avgRating = totalRatings > 0
    ? Math.round((feedbacks.reduce((a, f) => a + f.rating, 0) / totalRatings) * 10) / 10
    : null
  const ratingDist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  for (const f of feedbacks) {
    if (f.rating >= 1 && f.rating <= 5) (ratingDist as Record<number, number>)[f.rating]++
  }

  // ——— تکالیف ———
  const [totalCreated, totalChecked, uncheckedSubs, overdueTasks] = await Promise.all([
    db.task.count({ where: { student: studentWhere as never } }),
    db.task.count({ where: { student: studentWhere as never, status: 'checked' } }),
    db.submission.count({
      where: { task: { student: studentWhere as never }, checkedAt: null },
    }),
    db.task.count({
      where: {
        student: studentWhere as never,
        status: 'pending',
        dueDate: { lt: now },
      },
    }),
  ])

  // ——— مالی ———
  let finance: TeacherReport['finance'] = null
  try {
    const { financeOverview } = await import('@/lib/finance')
    const fin = await financeOverview(teacherId)
    if (fin) {
      const activePackages = await db.package.count({
        where: { student: studentWhere as never, status: 'active' },
      })
      finance = {
        monthIncome: fin.monthIncome ?? 0,
        totalDebt: fin.totalDebt ?? 0,
        activePackages,
      }
    }
  } catch { /* ماژول مالی در دسترس نیست */ }

  // ——— شاگردهای برتر ———
  const students = await db.student.findMany({
    where: studentWhere as never,
    select: {
      id: true, name: true, xp: true,
      sessions: { where: { status: 'held' }, select: { id: true } },
      tasks: { select: { status: true } },
    },
    orderBy: { xp: 'desc' },
    take: 10,
  })

  // دور ۶۶ — حضور شاگردهای برتر یک‌جا از دستهٔ آماده می‌آید (نه N+1)
  const attRatesTop = await attendanceStatsBatch(students.map((s) => s.id))
  const topStudents = students.map((s) => {
    const completed = s.tasks.filter((t) => t.status === 'checked' || t.status === 'submitted').length
    const total = s.tasks.length
    const taskRate = total > 0 ? Math.round((completed / total) * 100) : 0
    return {
      id: s.id,
      name: s.name,
      xp: s.xp || 0,
      sessionCount: s.sessions.length,
      taskCompletionRate: taskRate,
      attendanceRate: attRatesTop.get(s.id) ?? 0,
    }
  })
  topStudents.sort((a, b) => b.xp - a.xp)

  // ——— شاگردهای نیازمند توجه ———
  const allStudentsForRisk = await db.student.findMany({
    where: studentWhere as never,
    select: {
      id: true, name: true,
      tasks: { where: { status: 'pending', dueDate: { lt: now } }, select: { id: true } },
      // اپدیت فوق‌سنگین — جلسات آینده پنجرهٔ «آخرین جلسه» را نمی‌گرفتند:
      // ۱۰ جلسهٔ رزروشدهٔ فردا محکم می‌شد و نرخ حضور به ۱۰۰ «ریست» می‌شد
      sessions: { where: { date: { lt: now } }, orderBy: { date: 'desc' }, take: 1, select: { date: true } },
    },
  })

  const attRatesRisk = await attendanceStatsBatch(allStudentsForRisk.map((s) => s.id))
  const atRiskStudents: TeacherReport['atRiskStudents'] = []
  for (const s of allStudentsForRisk) {
    const absenceRate = 100 - (attRatesRisk.get(s.id) ?? 100)
    const overdueCount = s.tasks.length
    const lastSession = s.sessions[0]?.date.toISOString() ?? null

    const reasons: string[] = []
    if (overdueCount >= 2) reasons.push(`${faDigits(overdueCount)} تکلیف عقب‌افتاده`)
    if (absenceRate >= 40) reasons.push(`نرخ غیبت ${faDigits(absenceRate)}٪`)
    if (lastSession) {
      const daysSince = Math.floor((now.getTime() - new Date(lastSession).getTime()) / 86400_000)
      if (daysSince >= 14) reasons.push(`${faDigits(daysSince)} روز بی‌کلاس`)
    }

    if (reasons.length > 0) {
      atRiskStudents.push({
        id: s.id,
        name: s.name,
        reason: reasons.join('، '),
        overdueCount,
        absenceRate,
        lastSessionDate: lastSession,
      })
    }
  }
  atRiskStudents.sort((a, b) => b.overdueCount - a.overdueCount)

  const result: TeacherReport = {
    summary: {
      activeStudents,
      totalSessionsAllTime: allSessions.length,
      totalSessionsThisMonth: monthSessions.length,
      totalSessionsThisWeek: weekSessions.length,
      totalTeachingMinutes,
      teachingMinutesThisMonth,
      teachingMinutesThisWeek,
      canceledCount,
      makeupCount,
    },
    feedback: {
      totalRatings,
      averageRating: avgRating,
      ratingDistribution: ratingDist,
    },
    tasks: {
      totalCreated,
      totalChecked,
      uncheckedSubmissions: uncheckedSubs,
      overdueTasks,
    },
    finance,
    topStudents: topStudents.slice(0, 5),
    atRiskStudents: atRiskStudents.slice(0, 10),
  }
  teacherReportCache.set(cacheKey, { data: result, expiresAt: Date.now() + 5 * 60_000 })
  return result
}

/**
 * متن خلاصهٔ گزارش استاد برای تلگرام.
 */
export function formatTeacherReportSummary(report: TeacherReport): string {
  const hours = (min: number) => `${faDigits(Math.floor(min / 60))} ساعت ${faDigits(min % 60)} دقیقه`
  const lines = [
    '📊 <b>گزارش عملکرد استاد</b>',
    '',
    `<b>شاگردهای فعال:</b> ${faDigits(report.summary.activeStudents)}`,
    `<b>جلسات کل:</b> ${faDigits(report.summary.totalSessionsAllTime)}`,
    `<b>جلسات این ماه:</b> ${faDigits(report.summary.totalSessionsThisMonth)}`,
    `<b>ساعات تدریس کل:</b> ${hours(report.summary.totalTeachingMinutes)}`,
    `<b>ساعات تدریس این ماه:</b> ${hours(report.summary.teachingMinutesThisMonth)}`,
    `<b>لغو:</b> ${faDigits(report.summary.canceledCount)} | <b>جبرانی:</b> ${faDigits(report.summary.makeupCount)}`,
    '',
    report.feedback.averageRating
      ? `⭐ <b>میانگین نظرسنجی:</b> ${faDigits(report.feedback.averageRating)}/۵ (${faDigits(report.feedback.totalRatings)} نظر)`
      : '⭐ نظرسنجی ثبت نشده است',
    '',
    `📋 <b>تکالیف:</b> ${faDigits(report.tasks.totalCreated)} کل، ${faDigits(report.tasks.totalChecked)} بررسی‌شده، ${faDigits(report.tasks.uncheckedSubmissions)} بی‌بازبینی`,
    `⚠️ <b>عقب‌افتاده:</b> ${faDigits(report.tasks.overdueTasks)}`,
  ]

  if (report.finance) {
    lines.push(
      '',
      `💰 <b>درآمد ماه:</b> ${faDigits(report.finance.monthIncome)} تومان`,
      `💳 <b>بدهی کل:</b> ${faDigits(report.finance.totalDebt)} تومان`,
    )
  }

  if (report.atRiskStudents.length > 0) {
    lines.push('', '⚠️ <b>شاگردهای نیازمند توجه:</b>')
    for (const s of report.atRiskStudents.slice(0, 5)) {
      lines.push(`• ${s.name} — ${s.reason}`)
    }
  }

  return lines.join('\n')
}
