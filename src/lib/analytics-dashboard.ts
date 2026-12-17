import { db } from '@/lib/db'
import { faDigits } from '@/lib/jalali'

// کش داشبورد تحلیلی (۱۰ دقیقه — داده‌های تحلیلی زیاد تغییر نمی‌کنند)
let dashboardCache: { data: AnalyticsDashboard | null; expiresAt: number } | null = null
const DASHBOARD_CACHE_TTL = 10 * 60_000

export function clearDashboardCache(): void {
  dashboardCache = null
}

/**
 * ————————————————————————————————————————————————
 *  داشبورد تحلیلی آموزشی — analytics-dashboard.ts
 * ————————————————————————————————————————————————
 *
 *  تحلیل‌های کلان آموزشگاه:
 *   ۱) روند پیشرفت هر شاگرد (نمرات، تمرین، حضور در طول زمان)
 *   ۲) عملکرد کلاس‌ها (نرخ حضور، تکمیل تکلیف، رضایت)
 *   ۳) نرخ ریزش و بازگشت
 *   ۴) میزان مشارکت (تمرین، متن روزانه، تحویل به‌موقع)
 *   ۵) نمودارهای هفتگی/ماهانه
 *   ۶) خلاصهٔ مدیریتی برای ربات تلگرام
 */

// ————————— انواع —————————

export interface AnalyticsDashboard {
  overview: {
    totalStudents: number
    activeStudents: number
    newThisMonth: number
    churnedThisMonth: number
    retentionRate: number
  }
  engagement: {
    avgXp: number
    avgAttendanceRate: number
    avgTaskCompletionRate: number
    avgDailyTextRate: number
    submissionsThisWeek: number
    submissionsThisMonth: number
  }
  progressTrends: {
    month: string
    avgGrade: number | null
    avgAttendance: number
    submissions: number
    activeStudents: number
  }[]
  classPerformance: {
    level: string
    studentCount: number
    avgAttendance: number
    avgCompletion: number
    avgXp: number
  }[]
  weeklyActivity: {
    weekStart: string
    sessions: number
    submissions: number
    dailyTexts: number
    tasksCreated: number
  }[]
  riskSummary: {
    highRisk: number
    mediumRisk: number
    lowRisk: number
    noRisk: number
  }
}

// ————————— توابع —————————

export async function getAnalyticsDashboard(): Promise<AnalyticsDashboard> {
  // کش
  if (dashboardCache && dashboardCache.expiresAt > Date.now() && dashboardCache.data) {
    return dashboardCache.data
  }

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const weekAgo = new Date(now.getTime() - 7 * 24 * 3600_000)
  const monthAgo = new Date(now.getTime() - 30 * 24 * 3600_000)

  // ——— Overview ———
  const [totalStudents, activeStudents, newThisMonth] = await Promise.all([
    db.student.count({ where: { archived: false } }),
    db.student.count({ where: { archived: false, status: 'active' } }),
    db.student.count({ where: { archived: false, createdAt: { gte: monthStart } } }),
  ])

  // شاگردهای غیرفعال‌شده این ماه (از active به paused/finished یا archived)
  // اپدیت فوق‌سنگین — ریزش فقط شاگردهای «زنده» را می‌شمارد (archived نه):
  // قبلاً بایگانی‌ها در شمارش ریزش بودند ولی در مخرج نه → نرخ نگهداشتِ منفی
  const churnedThisMonth = await db.student.count({
    where: {
      updatedAt: { gte: monthStart },
      archived: false,
      AND: [
        { status: { in: ['paused', 'finished'] } },
      ],
    },
  })

  const retentionRate = totalStudents > 0
    ? Math.max(0, Math.min(100, Math.round(((totalStudents - churnedThisMonth) / totalStudents) * 100)))
    : 100

  // ——— Engagement ———
  const students = await db.student.findMany({
    where: { archived: false, status: 'active' },
    select: { id: true, xp: true, tasks: { select: { status: true } } },
  })

  const avgXp = students.length > 0
    ? Math.round(students.reduce((a, s) => a + (s.xp || 0), 0) / students.length)
    : 0

  // نرخ تکمیل تکلیف
  const completionRates = students.map((s) => {
    const total = s.tasks.length
    const done = s.tasks.filter((t) => t.status === 'submitted' || t.status === 'checked').length
    return total > 0 ? (done / total) * 100 : 0
  })
  const avgTaskCompletionRate = completionRates.length > 0
    ? Math.round(completionRates.reduce((a, b) => a + b, 0) / completionRates.length)
    : 0

  // نرخ حضور میانگین (از جلسات اخیر)
  const recentSessions = await db.session.findMany({
    where: { date: { gte: monthAgo }, status: { in: ['held', 'makeup', 'canceled'] } },
    select: { studentId: true, status: true },
  })
  const studentSessionMap = new Map<string, { total: number; attended: number }>()
  for (const s of recentSessions) {
    const cur = studentSessionMap.get(s.studentId) || { total: 0, attended: 0 }
    cur.total++
    if (s.status === 'held' || s.status === 'makeup') cur.attended++
    studentSessionMap.set(s.studentId, cur)
  }
  const attendanceRates = [...studentSessionMap.values()].map((v) =>
    v.total > 0 ? (v.attended / v.total) * 100 : 0
  )
  const avgAttendanceRate = attendanceRates.length > 0
    ? Math.round(attendanceRates.reduce((a, b) => a + b, 0) / attendanceRates.length)
    : 0

  // نرخ متن روزانه
  const dailyTextStudents = await db.dailyText.findMany({
    where: { at: { gte: weekAgo } },
    select: { studentId: true },
    distinct: ['studentId'],
  })
  const avgDailyTextRate = activeStudents > 0
    ? Math.round((dailyTextStudents.length / activeStudents) * 100)
    : 0

  const [submissionsThisWeek, submissionsThisMonth] = await Promise.all([
    db.submission.count({ where: { submittedAt: { gte: weekAgo } } }),
    db.submission.count({ where: { submittedAt: { gte: monthStart } } }),
  ])

  // ——— Progress Trends (۶ ماه اخیر) ———
  const progressTrends: AnalyticsDashboard['progressTrends'] = []
  for (let i = 5; i >= 0; i--) {
    const monthDate = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const nextMonth = new Date(now.getFullYear(), now.getMonth() - i + 1, 1)
    const monthLabel = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`

    const [grades, sessions, subs, active] = await Promise.all([
      db.gradeEntry.findMany({
        where: { at: { gte: monthDate, lt: nextMonth } },
        select: { score: true, maxScore: true },
      }),
      db.session.count({
        where: { date: { gte: monthDate, lt: nextMonth }, status: { in: ['held', 'makeup'] } },
      }),
      db.submission.count({
        where: { submittedAt: { gte: monthDate, lt: nextMonth } },
      }),
      db.student.count({
        where: { createdAt: { lt: nextMonth }, archived: false },
      }),
    ])

    const gradeScores = grades.map((g) => (g.score / g.maxScore) * 20)
    const avgGrade = gradeScores.length > 0
      ? Math.round((gradeScores.reduce((a, b) => a + b, 0) / gradeScores.length) * 10) / 10
      : null

    const attRate = active > 0 && sessions > 0 ? Math.round((sessions / active) * 100) : 0

    progressTrends.push({
      month: monthLabel,
      avgGrade,
      avgAttendance: Math.min(attRate, 100),
      submissions: subs,
      activeStudents: active,
    })
  }

  // ——— Class Performance (بر اساس سطح) ———
  const levels = await db.student.groupBy({
    by: ['level'],
    where: { archived: false, status: 'active', level: { not: null } },
    _count: { id: true },
    _avg: { xp: true },
  })

  const classPerformance: AnalyticsDashboard['classPerformance'] = []
  for (const lvl of levels) {
    if (!lvl.level) continue
    const levelStudents = await db.student.findMany({
      where: { archived: false, status: 'active', level: lvl.level },
      select: {
        id: true, xp: true,
        tasks: { select: { status: true } },
        sessions: { where: { date: { gte: monthAgo } }, select: { status: true } },
      },
    })

    const completionRates = levelStudents.map((s) => {
      const total = s.tasks.length
      const done = s.tasks.filter((t) => t.status === 'submitted' || t.status === 'checked').length
      return total > 0 ? (done / total) * 100 : 0
    })
    const avgCompletion = completionRates.length > 0
      ? Math.round(completionRates.reduce((a, b) => a + b, 0) / completionRates.length)
      : 0

    const attRates = levelStudents.map((s) => {
      const total = s.sessions.length
      const attended = s.sessions.filter((sess) => sess.status === 'held' || sess.status === 'makeup').length
      return total > 0 ? (attended / total) * 100 : 0
    })
    const avgAttendance = attRates.length > 0
      ? Math.round(attRates.reduce((a, b) => a + b, 0) / attRates.length)
      : 0

    classPerformance.push({
      level: lvl.level,
      studentCount: lvl._count.id,
      avgAttendance,
      avgCompletion,
      avgXp: Math.round(lvl._avg.xp || 0),
    })
  }
  classPerformance.sort((a, b) => b.studentCount - a.studentCount)

  // ——— Weekly Activity (۸ هفته اخیر) ———
  const weeklyActivity: AnalyticsDashboard['weeklyActivity'] = []
  for (let i = 7; i >= 0; i--) {
    const weekStart = new Date(now.getTime() - (i * 7 + 6) * 24 * 3600_000)
    weekStart.setHours(0, 0, 0, 0)
    const weekEnd = new Date(weekStart.getTime() + 7 * 24 * 3600_000)

    const [sessions, subs, dailies, tasks] = await Promise.all([
      db.session.count({
        where: { date: { gte: weekStart, lt: weekEnd }, status: { in: ['held', 'makeup'] } },
      }),
      db.submission.count({
        where: { submittedAt: { gte: weekStart, lt: weekEnd } },
      }),
      db.dailyText.count({
        where: { at: { gte: weekStart, lt: weekEnd } },
      }),
      db.task.count({
        where: { createdAt: { gte: weekStart, lt: weekEnd } },
      }),
    ])

    weeklyActivity.push({
      weekStart: weekStart.toISOString(),
      sessions, submissions: subs, dailyTexts: dailies, tasksCreated: tasks,
    })
  }

  // ——— Risk Summary (placeholder — تفصیلی در dropout-predictor) ———
  // محاسبهٔ سریع بر اساس شاخص‌های ساده
  let highRisk = 0, mediumRisk = 0, lowRisk = 0, noRisk = 0
  for (const s of students) {
    const overdue = s.tasks.filter((t) => t.status === 'pending').length
    const total = s.tasks.length
    const completionRate = total > 0 ? (s.tasks.filter((t) => t.status !== 'pending').length / total) * 100 : 100

    if (overdue >= 3 || completionRate < 30) highRisk++
    else if (overdue >= 2 || completionRate < 50) mediumRisk++
    else if (overdue >= 1 || completionRate < 70) lowRisk++
    else noRisk++
  }

  const result: AnalyticsDashboard = {
    overview: {
      totalStudents,
      activeStudents,
      newThisMonth,
      churnedThisMonth,
      retentionRate,
    },
    engagement: {
      avgXp,
      avgAttendanceRate,
      avgTaskCompletionRate,
      avgDailyTextRate,
      submissionsThisWeek,
      submissionsThisMonth,
    },
    progressTrends,
    classPerformance,
    weeklyActivity,
    riskSummary: { highRisk, mediumRisk, lowRisk, noRisk },
  }

  dashboardCache = { data: result, expiresAt: Date.now() + DASHBOARD_CACHE_TTL }
  return result
}

/**
 * خلاصهٔ مدیریتی برای تلگرام.
 */
export function formatAnalyticsSummary(d: AnalyticsDashboard): string {
  return [
    '📊 <b>داشبورد تحلیلی آموزشگاه</b>',
    '',
    `<b>شاگردان:</b> ${faDigits(d.overview.totalStudents)} کل، ${faDigits(d.overview.activeStudents)} فعال`,
    `<b>ورود این ماه:</b> ${faDigits(d.overview.newThisMonth)} | <b>ریزش:</b> ${faDigits(d.overview.churnedThisMonth)}`,
    `<b>نرخ نگهداشت:</b> ${faDigits(d.overview.retentionRate)}٪`,
    '',
    '<b>مشارکت:</b>',
    `  میانگین XP: ${faDigits(d.engagement.avgXp)}`,
    `  نرخ حضور: ${faDigits(d.engagement.avgAttendanceRate)}٪`,
    `  نرخ تکمیل تکلیف: ${faDigits(d.engagement.avgTaskCompletionRate)}٪`,
    `  نرخ متن روزانه: ${faDigits(d.engagement.avgDailyTextRate)}٪`,
    `  تحویل این هفته: ${faDigits(d.engagement.submissionsThisWeek)}`,
    '',
    `<b>ریزش:</b> 🔴 ${faDigits(d.riskSummary.highRisk)} | 🟡 ${faDigits(d.riskSummary.mediumRisk)} | 🟢 ${faDigits(d.riskSummary.lowRisk)}`,
  ].join('\n')
}
