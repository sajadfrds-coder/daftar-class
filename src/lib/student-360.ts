import { db } from '@/lib/db'
import { getAttendanceStats } from '@/lib/attendance'
import { computeStreak } from '@/lib/gamify'
import { formatJalali, faDigits } from '@/lib/jalali'
import { studentFinance } from '@/lib/finance'
// ————————— کش پروندهٔ جامع (۳ دقیقه) —————————
const s360Cache = new Map<string, { data: unknown; expiresAt: number }>()

export function clearStudent360Cache(): void {
  s360Cache.clear()
}


/**
 * ————————————————————————————————————————————————
 *  پروندهٔ جامع زبان‌آموز — Student 360
 * ————————————————————————————————————————————————
 *
 *  تجمیع همهٔ داده‌های یک شاگرد در یک پاسخ:
 *   • پروفایل کامل
 *   • حضور و غیاب پیشرفته
 *   • تکالیف و تحویل‌ها
 *   • نمرات
 *   • مالی
 *   • متن روزانه
 *   • پیشرفت (XP, streak, badges, CEFR)
 *   • جلسات پیش‌رو و اخیر
 *   • تحلیل AI
 */

export interface Student360 {
  profile: {
    id: string
    name: string
    email: string | null
    level: string | null
    status: string
    goal: string | null
    materials: string | null
    birthYear: number | null
    learningStyle: string | null
    photoPath: string | null
    teacherId: string | null
    tags: string | null
    referredBy: string | null
    createdAt: string
    telegramChatId: string | null
    parentEmail: string | null
    monthlyGoalMinutes: number | null
  }
  attendance: {
    totalSessions: number
    held: number
    canceled: number
    makeup: number
    onTime: number
    late: number
    excusedAbsence: number
    unexcusedAbsence: number
    attendanceRate: number
    avgLateMinutes: number
    recentSessions: { id: string; date: string; topics: string; status: string; attendance: string | null; lateMin: number | null }[]
  }
  tasks: {
    total: number
    pending: number
    submitted: number
    checked: number
    overdue: number
    submissionRate: number
    recentTasks: { id: string; title: string; status: string; dueDate: string | null; submittedAt: string | null }[]
  }
  grades: {
    entries: { id: string; title: string; score: number; maxScore: number; kind: string; at: string }[]
    average: number | null
    count: number
  }
  finance: { charges: number; paid: number; debt: number; activePackages: number } | null
  dailyTexts: { total: number; lastWeek: number; avgScore: number | null; lastSubmission: string | null }
  progress: {
    xp: number
    streakDays: number
    recordPracticeMin: number
    badges: string | null
    monthPracticeMinutes: number
    level: number
    toNextLevel: number
  }
  upcomingSessions: { id: string; date: string; topics: string; durationMin: number; confirmStatus: string | null }[]
  aiAnalysis: string | null
  recentSubmissions: { taskId: string; taskTitle: string; submittedAt: string; quality: number | null; checked: boolean }[]
}

export async function getStudent360(studentId: string): Promise<Student360 | null> {
  if (!studentId) return null

  // کش
  const cached = s360Cache.get(studentId)
  if (cached && cached.expiresAt > Date.now()) return cached.data as Student360 | null

  const student = await db.student.findUnique({
    where: { id: studentId },
    include: {
      sessions: { orderBy: { date: 'desc' }, take: 5 },
      tasks: { orderBy: { createdAt: 'desc' }, take: 10, include: { submission: true } },
    },
  })
  if (!student) return null

  const attendance = await getAttendanceStats(studentId)

  const allTasks = await db.task.findMany({
    where: { studentId },
    select: { id: true, title: true, status: true, dueDate: true, createdAt: true, submission: { select: { submittedAt: true, quality: true } } },
  })
  const pending = allTasks.filter((t) => t.status === 'pending').length
  const submitted = allTasks.filter((t) => t.status === 'submitted').length
  const checked = allTasks.filter((t) => t.status === 'checked').length
  const now = new Date()
  const overdue = allTasks.filter((t) => t.status === 'pending' && t.dueDate && t.dueDate < now).length
  const submissionRate = allTasks.length > 0 ? Math.round(((submitted + checked) / allTasks.length) * 100) : 0

  const grades = await db.gradeEntry.findMany({
    where: { studentId },
    orderBy: { at: 'desc' },
    take: 20,
  })
  const gradeScores = grades.map((g) => (g.score / g.maxScore) * 20)
  const avgGrade = gradeScores.length > 0
    ? Math.round((gradeScores.reduce((a, b) => a + b, 0) / gradeScores.length) * 10) / 10
    : null

  const fin = await studentFinance(studentId).catch(() => null)

  const weekAgo = new Date(now.getTime() - 7 * 24 * 3600_000)
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const dailyTextsAll = await db.dailyText.findMany({
    where: { studentId, at: { gte: weekAgo } },
    select: { aiScore: true, at: true },
  })
  const dailyScores = dailyTextsAll.map((d) => d.aiScore).filter((s): s is number => s !== null)
  const avgDailyScore = dailyScores.length > 0
    ? Math.round((dailyScores.reduce((a, b) => a + b, 0) / dailyScores.length) * 10) / 10
    : null
  const dailyTotal = await db.dailyText.count({ where: { studentId } })
  const lastDaily = await db.dailyText.findFirst({
    where: { studentId }, orderBy: { at: 'desc' }, select: { at: true },
  })

  const practiceTasks = await db.task.findMany({
    where: { studentId, timeReportedAt: { gte: monthStart } },
    select: { timeSpentMin: true },
  })
  const monthPracticeMinutes = practiceTasks.reduce((a, t) => a + (t.timeSpentMin || 0), 0)
  const streakDays = computeStreak(
    allTasks.map((t) => ({
      status: t.status,
      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
      // اپدیت فوق‌سنگین — زنجیره واقعاً حساب می‌شود: قبلاً submission همیشه null بود
      // و زنجیره در پرونده/داشبورد ربات برای همهٔ شاگردها صفر فریز بود
      submission: t.submission
        ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality }
        : null,
    }))
  )
  const xp = student.xp || 0
  const level = Math.floor(xp / 100) + 1
  const toNextLevel = 100 - (xp % 100)

  const upcoming = await db.session.findMany({
    where: { studentId, date: { gte: now }, status: { not: 'canceled' } },
    orderBy: { date: 'asc' }, take: 5,
    select: { id: true, date: true, topics: true, durationMin: true, confirmStatus: true },
  })

  const recentSubs = await db.submission.findMany({
    where: { task: { studentId } },
    orderBy: { submittedAt: 'desc' }, take: 5,
    include: { task: { select: { title: true } } },
  })

  const result: Student360 = {
    profile: {
      id: student.id, name: student.name, email: student.email, level: student.level,
      status: student.status, goal: student.goal, materials: student.materials,
      birthYear: student.birthYear, learningStyle: student.learningStyle,
      photoPath: student.photoPath, teacherId: student.teacherId, tags: student.tags,
      referredBy: student.referredBy, createdAt: student.createdAt.toISOString(),
      telegramChatId: student.telegramChatId, parentEmail: student.parentEmail,
      monthlyGoalMinutes: student.monthlyGoalMinutes,
    },
    attendance,
    tasks: {
      total: allTasks.length, pending, submitted, checked, overdue, submissionRate,
      recentTasks: allTasks.slice(0, 10).map((t) => ({
        id: t.id, title: t.title, status: t.status,
        dueDate: t.dueDate?.toISOString() ?? null,
        // اپدیت فوق‌سنگین — زمان تحویل واقعی به‌جای null ثابت
        submittedAt: t.submission?.submittedAt.toISOString() ?? null,
      })),
    },
    grades: {
      entries: grades.map((g) => ({
        id: g.id, title: g.title, score: g.score, maxScore: g.maxScore,
        kind: g.kind, at: g.at.toISOString(),
      })),
      average: avgGrade, count: grades.length,
    },
    finance: fin ? {
      charges: fin.charges, paid: fin.paid, debt: Math.max(0, fin.debt), activePackages: 0,
    } : null,
    dailyTexts: {
      total: dailyTotal, lastWeek: dailyTextsAll.length, avgScore: avgDailyScore,
      lastSubmission: lastDaily?.at.toISOString() ?? null,
    },
    progress: {
      xp, streakDays, recordPracticeMin: student.recordPracticeMin || 0,
      badges: student.badges, monthPracticeMinutes, level, toNextLevel,
    },
    upcomingSessions: upcoming.map((s) => ({
      id: s.id, date: s.date.toISOString(), topics: s.topics,
      durationMin: s.durationMin, confirmStatus: s.confirmStatus,
    })),
    aiAnalysis: student.analysis,
    recentSubmissions: recentSubs.map((s) => ({
      taskId: s.taskId, taskTitle: s.task.title, submittedAt: s.submittedAt.toISOString(),
      quality: s.quality, checked: s.checkedAt !== null,
    })),
  }

  s360Cache.set(studentId, { data: result, expiresAt: Date.now() + 3 * 60_000 })
  return result
}
