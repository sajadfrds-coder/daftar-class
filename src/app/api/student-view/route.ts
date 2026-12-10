import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'
import { getBotUsername, autoSyncThrottled } from '@/lib/telegram'
import { persianMonthStart } from '@/lib/jalali'
import { monthlyPoints } from '@/lib/analytics'
import { studentPerms } from '@/lib/permissions'

export async function GET(request: Request) {
  try {
    await schemaReady
    // اگر شاگرد همین الان از تلگرام برگشته باشد (پس از زدن Start)،
    // سینک اهرم‌شده گفتگوی او را وصل می‌کند — بدون دخالت استاد
    autoSyncThrottled().catch(() => {})
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400 })

    const student = await db.student.findUnique({ where: { token } })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404 })

    const [tasks, teacherName, telegramBotUsername, sessions, upcoming] = await Promise.all([
      db.task.findMany({
        where: { studentId: student.id },
        orderBy: { createdAt: 'desc' },
        include: { items: { orderBy: { order: 'asc' } }, submission: true, attachments: true },
      }),
      getTeacherName(),
      // با کش درون‌حافظه‌ای — دیگر هر باز شدن صفحهٔ شاگرد منتظر api.telegram.org نمی‌ماند
      getBotUsername().catch(() => null),
      db.session.findMany({
        where: { studentId: student.id, status: { in: ['held', 'makeup'] } },
        orderBy: { date: 'desc' },
        take: 6,
        include: { feedback: true },
      }),
      // کلاس‌های پیش‌رو + وضعیت تایید (نسخهٔ ۶: بعد از تایید شاگرد در پروفایل ثبت می‌شود)
      db.session.findMany({
        where: { studentId: student.id, date: { gte: new Date() }, status: { not: 'canceled' } },
        orderBy: { date: 'asc' },
        take: 4,
      }),
    ])

    // پیوستهای تکلیف مادر برای نسخههای هفتگی هم نمایش داده میشود
    const parentIds = [...new Set(tasks.map((t) => t.parentTaskId).filter(Boolean) as string[])]
    const parentAttachments = parentIds.length
      ? await db.taskAttachment.findMany({ where: { taskId: { in: parentIds } } })
      : []
    const attMap = new Map(parentAttachments.map((a) => [a.taskId, a]))

    // هم‌تمرینیهای تکالیف جفتی — نام شاگردهای دیگر با همان pairId
    const pairIds = [...new Set(tasks.map((t) => t.pairId).filter(Boolean) as string[])]
    const pairTasks = pairIds.length
      ? await db.task.findMany({
          where: { pairId: { in: pairIds }, studentId: { not: student.id } },
          include: { student: { select: { name: true } } },
        })
      : []
    const pairPartners = new Map<string, string[]>()
    for (const pt of pairTasks) {
      const list = pairPartners.get(pt.pairId!) || []
      if (!list.includes(pt.student.name)) list.push(pt.student.name)
      pairPartners.set(pt.pairId!, list)
    }

    // تکلیف وابسته — قفل تا تحویلِ تکلیف مبنا
    const taskById = new Map(tasks.map((t) => [t.id, t]))
    const isLocked = (t: (typeof tasks)[number]): { locked: boolean; lockedByTitle: string | null } => {
      if (!t.dependsOnTaskId) return { locked: false, lockedByTitle: null }
      const dep = taskById.get(t.dependsOnTaskId)
      if (!dep) return { locked: false, lockedByTitle: null }
      // اگر تکلیف مبنا تحویل یا بررسی شده → باز است
      if (dep.status === 'submitted' || dep.status === 'checked') {
        return { locked: false, lockedByTitle: null }
      }
      return { locked: true, lockedByTitle: dep.title }
    }

    // مجموع دقیقههای تمرین این ماه شمسی (هدف ماهانه)
    const monthStart = persianMonthStart(new Date())
    const monthPracticeMinutes = Math.round(
      tasks
        .filter((t) => t.submission && new Date(t.submission.submittedAt) >= monthStart)
        .reduce((sum, t) => sum + (t.submission?.practiceSeconds ?? 0), 0) / 60
    )

    // رتبهٔ ماه شمسی در کلاس — امتیاز همهٔ شاگردها با همین روش محاسبه می‌شود
    const classStudents = await db.task.findMany({
      where: {
        status: { not: 'pending' },
        submission: { submittedAt: { gte: monthStart } },
      },
      select: { studentId: true, dueDate: true, submission: { select: { submittedAt: true, quality: true } } },
    })
    const ptsByStudent = new Map<string, number>()
    for (const t of classStudents) {
      if (!t.submission) continue
      let pts = (ptsByStudent.get(t.studentId) || 0) + 10
      if (t.submission.quality) pts += t.submission.quality * 5
      if (t.dueDate && t.submission.submittedAt <= t.dueDate) pts += 5
      ptsByStudent.set(t.studentId, pts)
    }
    // همهٔ شاگردهای کلاس در شمارش رتبه حاضرند (حتی بی‌امتیاز)
    const allClassStudents = await db.student.findMany({
      where: { archived: false },
      select: { id: true },
    })
    const allStudentIds = new Set<string>(allClassStudents.map((s) => s.id))
    const myPoints = monthlyPoints(
      tasks.map((t) => ({
        id: t.id,
        studentId: t.studentId,
        studentName: student.name,
        title: t.title,
        status: t.status,
        dueDate: t.dueDate?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString(),
        items: [],
        submission: t.submission
          ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality }
          : null,
      })),
      monthStart.toISOString()
    )
    ptsByStudent.set(student.id, myPoints)
    const ranked = [...ptsByStudent.entries()].sort((a, b) => b[1] - a[1])
    const myRank = ranked.findIndex(([id]) => id === student.id) + 1

    // نظرسنجی آخرین جلسه — اگر در ۱۰ روز گذشته باشد و هنوز نظر نداده
    const TEN_DAYS = 10 * 24 * 3600 * 1000
    const surveyTarget = sessions.find(
      (s) => !s.feedback && Date.now() - s.date.getTime() <= TEN_DAYS && s.date.getTime() <= Date.now()
    )

    // وضعیت گوگل درایو شخصی شاگرد (نسخهٔ ۱۵)
    const gconn = await db.googleConnection.findUnique({ where: { studentId: student.id } }).catch(() => null)

    return NextResponse.json({
      name: student.name,
      level: student.level,
      teacherName,
      photoPath: student.photoPath,
      monthlyGoalMinutes: student.monthlyGoalMinutes,
      monthPracticeMinutes,
      telegramBotUsername,
      telegramConnected: Boolean(student.telegramChatId),
      // گوگل درایو شخصی — وصل است یا نه + تعداد فایل‌ها
      googleDrive: gconn && gconn.status === 'active'
        ? { connected: true, email: gconn.googleEmail, filesCount: gconn.filesCount }
        : { connected: false, email: null, filesCount: 0 },
      // دسترسی‌های تفصیلی این شاگرد (نسخهٔ ۱۴) — بخش خاموش از صفحه حذف می‌شود
      permissions: studentPerms(student),
      // رتبهٔ ماه و امتیاز ماه
      monthRank: { rank: myRank, total: allStudentIds.size, points: myPoints },
      // جلسات اخیر (برای نظرسنجی و تقویم)
      sessions: sessions.map((s) => ({
        id: s.id,
        date: s.date.toISOString(),
        topics: s.topics,
        durationMin: s.durationMin,
        rating: s.feedback?.rating ?? null,
      })),
      // کلاس‌های پیش‌رو + وضعیت تایید شاگرد
      upcomingSessions: upcoming.map((s) => ({
        id: s.id,
        date: s.date.toISOString(),
        topics: s.topics,
        durationMin: s.durationMin,
        confirmStatus: s.confirmStatus,
      })),
      // جلسهای که نظر میخواهد
      feedbackRequest: surveyTarget
        ? { sessionId: surveyTarget.id, date: surveyTarget.date.toISOString(), topics: surveyTarget.topics }
        : null,
      tasks: tasks.map((t) => {
        const attachments = [
          ...t.attachments,
          ...(t.parentTaskId && attMap.has(t.parentTaskId) ? [attMap.get(t.parentTaskId)!] : []),
        ]
        const lock = isLocked(t)
        return {
          id: t.id,
          title: t.title,
          dueDate: t.dueDate?.toISOString() ?? null,
          status: t.status,
          sentAt: t.sentAt?.toISOString() ?? null,
          locked: lock.locked,
          lockedByTitle: lock.lockedByTitle,
          // همتمرینیهای تمرین جفتی
          pairPartners: t.pairId ? pairPartners.get(t.pairId) || [] : [],
          items: t.items.map((i) => ({
            id: i.id,
            text: i.text,
            order: i.order,
            done: i.done,
            doneAt: i.doneAt?.toISOString() ?? null,
            difficulty: i.difficulty,
            confidence: i.confidence,
          })),
          attachments: attachments.map((a) => ({ id: a.id, fileName: a.fileName, filePath: a.filePath })),
          submission: t.submission
            ? {
                driveLink: t.submission.driveLink,
                note: t.submission.note,
                fileName: t.submission.fileName,
                audioPath: t.submission.audioPath,
                audioName: t.submission.audioName,
                feedbackAudioPath: t.submission.feedbackAudioPath,
                feedbackAudioName: t.submission.feedbackAudioName,
                practiceSeconds: t.submission.practiceSeconds,
                submittedAt: t.submission.submittedAt.toISOString(),
                feedback: t.submission.feedback,
                quality: t.submission.quality,
              }
            : null,
        }
      }),
    })
  } catch (e) {
    console.error('GET /api/student-view error', e)
    return NextResponse.json({ error: 'خطا در دریافت اطلاعات' }, { status: 500 })
  }
}
