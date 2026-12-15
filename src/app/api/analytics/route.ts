import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { currentTeacher } from '@/lib/teachers'
import {
  weeklyProgress,
  activityHeatmap,
  suggestCefr,
  classStats,
  suggestNextTasks,
  monthlyLeaderboard,
  type AnalyticsTask,
} from '@/lib/analytics'
import { computeStreak } from '@/lib/gamify'

/**
 * تحلیل کلاس — آمار کلی، سخت‌ترین تمرین‌ها، جدول قهرمانی ماه،
 * پیشرفت/نقشهٔ حرارتی هر شاگرد، سطح CEFR و پیشنهاد تکلیف.
 * GET /api/analytics            → نمای کلاس
 * GET /api/analytics?student=ID → جزئیات یک شاگرد
 */
function toAnalyticsTask(t: {
  id: string
  studentId: string
  title: string
  status: string
  dueDate: Date | null
  createdAt: Date
  items: { text: string; done: boolean; doneAt: Date | null; difficulty: number | null; confidence: number | null }[]
  submission: { submittedAt: Date; quality: number | null } | null
}, studentName: string): AnalyticsTask {
  return {
    id: t.id,
    studentId: t.studentId,
    studentName,
    title: t.title,
    status: t.status,
    dueDate: t.dueDate?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
    items: t.items.map((i) => ({
      text: i.text,
      done: i.done,
      doneAt: i.doneAt?.toISOString() ?? null,
      difficulty: i.difficulty,
      confidence: i.confidence,
    })),
    submission: t.submission
      ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality }
      : null,
  }
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const teacher = await currentTeacher(request)
    if (!teacher) return NextResponse.json({ loginRequired: true }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('student') || ''

    const [students, tasksRaw, sessionsRaw] = await Promise.all([
      db.student.findMany({
        where: { archived: false, teacherId: teacher.id },
        orderBy: { createdAt: 'asc' },
      }),
      db.task.findMany({
        where: { student: { teacherId: teacher.id } },
        orderBy: { createdAt: 'desc' },
        include: { items: true, submission: true },
      }),
      db.session.findMany({
        where: { student: { teacherId: teacher.id } },
        include: { feedback: true },
      }),
    ])
    const nameById = new Map(students.map((s) => [s.id, s.name]))
    const tasks = tasksRaw.map((t) => toAnalyticsTask(t, nameById.get(t.studentId) || ''))

    // ——— نمای کلاس ———
    if (!studentId) {
      const stats = classStats(students.length, tasks)
      const rows = students.map((s) => ({
        studentId: s.id,
        studentName: s.name,
        tasks: tasks.filter((t) => t.studentId === s.id),
      }))
      const streaks = students.map((s) => ({
        studentId: s.id,
        streakDays: computeStreak(tasks.filter((t) => t.studentId === s.id)),
      }))
      const leaderboard = monthlyLeaderboard(rows, streaks)

      // نظرسنجی‌های اخیر جلسات
      const recentFeedback = sessionsRaw
        .filter((s) => s.feedback)
        .sort((a, b) => (b.feedback!.createdAt > a.feedback!.createdAt ? 1 : -1))
        .slice(0, 12)
        .map((s) => ({
          studentName: nameById.get(s.studentId) || '',
          date: s.date.toISOString(),
          topics: s.topics,
          rating: s.feedback!.rating,
          comment: s.feedback!.comment,
        }))

      // گزارش جامع نظرسنجی (نسخهٔ ۳۲): نرخ پاسخ، میانگین، توزیع ستاره‌ها
      const heldSessions = sessionsRaw.filter((s) => s.status === 'held' || s.status === 'makeup')
      const withFeedback = sessionsRaw.filter((s) => s.feedback)
      const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as Record<number, number>
      for (const s of withFeedback) {
        const r = Math.max(1, Math.min(5, Math.round(s.feedback!.rating)))
        dist[r] += 1
      }
      const surveyStats = {
        sessions: heldSessions.length,
        responded: withFeedback.length,
        responseRate: heldSessions.length ? Math.round((withFeedback.length / heldSessions.length) * 100) : 0,
        avg: withFeedback.length ? Math.round((withFeedback.reduce((a, s) => a + s.feedback!.rating, 0) / withFeedback.length) * 10) / 10 : null,
        distribution: [dist[1], dist[2], dist[3], dist[4], dist[5]],
        comments: withFeedback.filter((s) => s.feedback!.comment).length,
      }

      // نمای خلاصهٔ هر شاگرد برای انتخابگر
      const summaries = students.map((s) => {
        const st = tasks.filter((t) => t.studentId === s.id)
        const cefr = suggestCefr(st)
        const streak = computeStreak(st)
        const submitted = st.filter((t) => t.submission).length
        return {
          id: s.id,
          name: s.name,
          level: s.level,
          suggestedCefr: cefr.level,
          cefrReason: cefr.reason,
          streakDays: streak,
          submitted,
          taskCount: st.length,
        }
      })

      return NextResponse.json({ stats, leaderboard, recentFeedback, surveyStats, students: summaries })
    }

    // ——— جزئیات یک شاگرد ———
    const student = students.find((s) => s.id === studentId)
    if (!student) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })

    const myTasks = tasks.filter((t) => t.studentId === studentId)
    const mySessions = sessionsRaw
      .filter((s) => s.studentId === studentId)
      .map((s) => ({ date: s.date.toISOString(), status: s.status }))

    // بازخوردهای استاد روی این شاگرد — برای موتور پیشنهاد
    const feedbackTexts = (
      await db.submission.findMany({
        where: { task: { studentId } },
        select: { feedback: true },
      })
    )
      .map((s) => s.feedback || '')
      .filter(Boolean)

    const sessionsWithFeedback = sessionsRaw
      .filter((s) => s.studentId === studentId && s.feedback)
      .map((s) => ({
        date: s.date.toISOString(),
        topics: s.topics,
        rating: s.feedback!.rating,
        comment: s.feedback!.comment,
      }))

    return NextResponse.json({
      student: {
        id: student.id,
        name: student.name,
        level: student.level,
      },
      progress: weeklyProgress(myTasks, 12),
      heatmap: activityHeatmap(myTasks, mySessions, 91),
      cefr: suggestCefr(myTasks),
      suggestions: suggestNextTasks(myTasks, feedbackTexts),
      sessionFeedbacks: sessionsWithFeedback,
    })
  } catch (e) {
    console.error('GET /api/analytics error', e)
    return NextResponse.json({ error: 'خطا در تحلیل داده‌ها' }, { status: 500 })
  }
}
