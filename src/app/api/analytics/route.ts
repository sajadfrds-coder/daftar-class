import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { currentTeacher } from '@/lib/teachers'
import { errorResponse } from '@/lib/rbac'
import {
  weeklyProgress,
  activityHeatmap,
  suggestCefr,
  classStats,
  suggestNextTasks,
  monthlyLeaderboard,
  type AnalyticsTask,
} from '@/lib/analytics'
import {
  attendanceStats,
  weeklyAttendanceTrend,
  dropoutRisk,
  gradeTrend,
} from '@/lib/analytics-extra'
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
    const now = new Date()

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
        // دور ۳۱ (مرحلهٔ ۲۶ ممیزی) — ترتیب نزولی: بدون orderBy، «آخرین جلسه» برای
        // ریسک ریزش قدیمی‌ترین ردیف می‌شد → همهٔ شاگردها «مدت‌ها بی‌کلاس» و در خطر
        // ریزش دیده می‌شدند. ترتیبِ نزولیِ قطعی + مرتب‌سازی صریح در rowsByStudent.
        orderBy: { date: 'desc' },
      }),
    ])
    const nameById = new Map(students.map((s) => [s.id, s.name]))
    const tasks = tasksRaw.map((t) => toAnalyticsTask(t, nameById.get(t.studentId) || ''))

    // ——— ردیف‌های حضور برای هر شاگرد (حضور و غیاب پیشرفته) ———
    const rowsByStudent = new Map<string, { date: string; status: string; attendance: string | null; lateMin: number | null }[]>()
    for (const s of sessionsRaw) {
      const list = rowsByStudent.get(s.studentId) || []
      list.push({ date: s.date.toISOString(), status: s.status, attendance: s.attendance, lateMin: s.lateMin })
      rowsByStudent.set(s.studentId, list)
    }
    // دور ۳۱ (مرحلهٔ ۲۶): ترتیب ردیف‌ها نباید به ترتیبِ اتفاقیِ دیتابیس وابسته
    // باشد —attendanceStats و «آخرین جلسه» به [0] تکیه می‌کنند. یک‌بار برای همیشه
    // نزولی مرتب می‌کنیم تا held[0] همیشه تازه‌ترین جلسه باشد.
    for (const list of rowsByStudent.values()) list.sort((a, b) => (a.date < b.date ? 1 : -1))
    const attOf = (studentId: string) => attendanceStats(rowsByStudent.get(studentId) || [])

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

      // نمای خلاصهٔ هر شاگرد برای انتخابگر — حالا با نرخ حضور
      const summaries = students.map((s) => {
        const st = tasks.filter((t) => t.studentId === s.id)
        const cefr = suggestCefr(st)
        const streak = computeStreak(st)
        const submitted = st.filter((t) => t.submission).length
        const att = attOf(s.id)
        return {
          id: s.id,
          name: s.name,
          level: s.level,
          status: s.status,
          suggestedCefr: cefr.level,
          cefrReason: cefr.reason,
          streakDays: streak,
          submitted,
          taskCount: st.length,
          attendanceRate: att.rate,
          markedCount: att.marked,
        }
      })

      // ——— ریسک ریزش (محاسبهٔ قطعی) ———
      const dropout = dropoutRisk(
        students.map((s) => {
          // اپدیت فوق‌سنگین — فقط جلساتِ گذشته و غیرلغو: جلسات آینده «آخرین جلسه» نمی‌شوند
          const held = (rowsByStudent.get(s.id) || []).filter((r) => r.status !== 'canceled' && new Date(r.date) < now)
          held.sort((a, b) => (a.date < b.date ? 1 : -1))
          const last = held.length > 0 ? held[0].date : null
          const stTasks = tasks.filter((t) => t.studentId === s.id)
          const att = attOf(s.id)
          return {
            studentId: s.id,
            studentName: s.name,
            lastSessionAt: last,
            attendanceRate: att.rate,
            markedCount: att.marked,
            taskCount: stTasks.length,
            pendingCount: stTasks.filter((t) => t.status === 'pending').length,
            status: s.status,
          }
        })
      )

      // ——— عملکرد اساتید (فقط مالک) ———
      const roleRow = await db.teacher.findUnique({ where: { id: teacher.id }, select: { role: true } })
      let teacherPerformance: { teacherId: string; name: string; students: number; sessions30d: number; hours30d: number; avgRating: number | null; attendanceRate: number | null }[] | null = null
      if (roleRow?.role === 'owner') {
        const teachers = await db.teacher.findMany({ select: { id: true, name: true } })
        const since = new Date(Date.now() - 30 * 24 * 3600 * 1000)
        const all = await db.session.findMany({
          where: { student: { teacherId: { in: teachers.map((t) => t.id) } }, date: { gte: since } },
          select: {
            date: true, durationMin: true, status: true, attendance: true, studentId: true,
            feedback: { select: { rating: true } },
            student: { select: { teacherId: true } },
          },
        })
        const studentCounts = await db.student.groupBy({
          by: ['teacherId'],
          where: { archived: false, teacherId: { in: teachers.map((t) => t.id) } },
          _count: { _all: true },
        })
        teacherPerformance = teachers.map((t) => {
          const mine = all.filter((s) => s.student.teacherId === t.id)
          const heldMine = mine.filter((s) => s.status !== 'canceled')
          const rated = mine.map((s) => s.feedback?.rating).filter((r): r is number => typeof r === 'number')
          const markedMine = heldMine.filter((s) => s.attendance)
          const effective = heldMine.filter((s) => s.attendance === 'present' || s.attendance === 'late')
          return {
            teacherId: t.id,
            name: t.name,
            students: studentCounts.find((c) => c.teacherId === t.id)?._count._all || 0,
            sessions30d: heldMine.length,
            hours30d: Math.round((heldMine.reduce((sum, s) => sum + s.durationMin, 0) / 60) * 10) / 10,
            avgRating: rated.length > 0 ? Number((rated.reduce((a, b) => a + b, 0) / rated.length).toFixed(1)) : null,
            attendanceRate: markedMine.length > 0 ? Math.round((effective.length / markedMine.length) * 100) : null,
          }
        })
      }

      return NextResponse.json({
        stats,
        leaderboard,
        recentFeedback,
        students: summaries,
        dropout,
        teacherPerformance,
      })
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

    // ——— روند نمرات + روند هفتگی حضور این شاگرد ———
    const [myGrades] = await Promise.all([
      db.gradeEntry.findMany({
        where: { studentId },
        orderBy: { at: 'desc' },
        take: 20,
        select: { title: true, score: true, maxScore: true, at: true },
      }),
    ])
    const gradeSeries = gradeTrend(
      myGrades.map((g) => ({ title: g.title, score: g.score, maxScore: g.maxScore, at: g.at.toISOString() }))
    )
    const attendanceTrend = weeklyAttendanceTrend(rowsByStudent.get(studentId) || [], 12)
    const myAtt = attOf(studentId)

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
      gradeTrend: gradeSeries,
      attendanceTrend,
      attendance: myAtt,
    })
  } catch (e) {
    // دور ۶۶ — خطا از دروازهٔ مرکزی: HttpError→کد خودش + لاگ ساخت‌یافته
    return errorResponse(e, { scope: 'GET /api/analytics', fallback: 'خطا در تحلیل داده‌ها' })
  }
}
