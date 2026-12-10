import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { seedIfEmpty } from '@/lib/seed'
import { getSmtp, getDrive, getTeacherName, effectivePublicBaseUrl, getPublicBaseUrlRaw } from '@/lib/settings'
import { getTelegram, getBotUsername } from '@/lib/telegram'
import { runMaintenanceThrottled } from '@/lib/scheduler'
import { ensureDefaultTeacher, currentTeacher, listTeachers } from '@/lib/teachers'
import type { AppData, StudentStats, StudentWithStats, TaskDTO } from '@/lib/types'

export async function GET(request: Request) {
  try {
    await seedIfEmpty()
    await ensureDefaultTeacher()

    // استادِ جاری — داده‌ها فقط از او دیده می‌شود (حالت چند-استاد)
    const teacher = await currentTeacher(request)
    if (!teacher) {
      return NextResponse.json({ loginRequired: true }, { status: 401 })
    }

    // تکالیف هفتگی و یادآوری‌های خودکار — حداکثر هر ۱۰ دقیقه، نه در هر Poll
    runMaintenanceThrottled().catch(() => {})

    // سه کوئری مستقل (بدون تودرتوییِ تکراری) و گروه‌بندی در حافظه —
    // قبلاً جلسات و تکالیف هر شاگرد دو بار (هم داخل student هم جدا) لود می‌شدند
    const [students, sessionsRaw, tasksRaw, teacherName, smtp, drive, publicBaseUrl, publicBaseUrlRaw, templatesRaw, telegram, telegramBotUsername, teachers] = await Promise.all([
      db.student.findMany({ where: { archived: false, teacherId: teacher.id }, orderBy: { createdAt: 'asc' } }),
      db.session.findMany({ where: { student: { teacherId: teacher.id } }, orderBy: { date: 'desc' } }),
      db.task.findMany({
        where: { student: { teacherId: teacher.id } },
        orderBy: { createdAt: 'desc' },
        include: { student: true, items: { orderBy: { order: 'asc' } }, submission: true, attachments: true, edits: { orderBy: { at: 'desc' }, take: 30 } },
      }),
      getTeacherName(),
      getSmtp(),
      getDrive(),
      effectivePublicBaseUrl(request),
      getPublicBaseUrlRaw(),
      db.taskTemplate.findMany({ orderBy: { createdAt: 'desc' } }),
      getTelegram(),
      getBotUsername(),
      listTeachers(),
    ])

    // گروه‌بندی در حافظه
    const sessionsByStudent = new Map<string, typeof sessionsRaw>()
    for (const s of sessionsRaw) {
      const list = sessionsByStudent.get(s.studentId)
      if (list) list.push(s)
      else sessionsByStudent.set(s.studentId, [s])
    }
    const tasksByStudent = new Map<string, typeof tasksRaw>()
    for (const t of tasksRaw) {
      const list = tasksByStudent.get(t.studentId)
      if (list) list.push(t)
      else tasksByStudent.set(t.studentId, [t])
    }
    const studentNameById = new Map(students.map((s) => [s.id, s.name]))

    const studentsOut: StudentWithStats[] = students.map((s) => {
      const sTasks = tasksByStudent.get(s.id) ?? []
      const sSessions = (sessionsByStudent.get(s.id) ?? []).slice().sort((a, b) => b.date.getTime() - a.date.getTime())
      const qualities = sTasks
        .map((t) => t.submission?.quality)
        .filter((q): q is number => typeof q === 'number')
      // جلسات لغوشده ساعت تدریس حساب نمیشوند
      const heldSessions = sSessions.filter((x) => x.status !== 'canceled')
      const stats: StudentStats = {
        totalMin: heldSessions.reduce((sum, x) => sum + x.durationMin, 0),
        sessionCount: heldSessions.length,
        canceledCount: sSessions.filter((x) => x.status === 'canceled').length,
        taskCount: sTasks.length,
        submittedCount: sTasks.filter((t) => t.status === 'submitted').length,
        checkedCount: sTasks.filter((t) => t.status === 'checked').length,
        pendingCount: sTasks.filter((t) => t.status === 'pending').length,
        avgQuality: qualities.length
          ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10
          : null,
        lastSessionDate: heldSessions[0]?.date?.toISOString() ?? null,
      }
      return {
        id: s.id,
        name: s.name,
        email: s.email,
        level: s.level,
        notes: s.notes,
        token: s.token,
        parentToken: s.parentToken,
        telegramChatId: s.telegramChatId,
        createdAt: s.createdAt.toISOString(),
        birthYear: s.birthYear,
        goal: s.goal,
        materials: s.materials,
        photoPath: s.photoPath,
        status: s.status,
        monthlyGoalMinutes: s.monthlyGoalMinutes,
        parentEmail: s.parentEmail,
        parentChatId: s.parentChatId,
        familyKey: s.familyKey,
        teacherId: s.teacherId,
        // ——— ربات نسخهٔ ۴ ———
        birthday: s.birthday,
        xp: s.xp,
        recordPracticeMin: s.recordPracticeMin,
        badges: s.badges,
        silencioUntil: s.silencioUntil ? s.silencioUntil.toISOString() : null,
        // ——— دسترسی‌های تفصیلی (نسخهٔ ۱۴) ———
        permissions: s.permissions ?? null,
        stats,
      }
    })

    const sessions = sessionsRaw.map((s) => ({
      id: s.id,
      studentId: s.studentId,
      studentName: studentNameById.get(s.studentId) ?? '',
      date: s.date.toISOString(),
      durationMin: s.durationMin,
      topics: s.topics,
      notes: s.notes,
      status: s.status,
      createdAt: s.createdAt.toISOString(),
      confirmStatus: s.confirmStatus ?? null,
      confirmSentAt: s.confirmSentAt?.toISOString() ?? null,
      confirmAnswerAt: s.confirmAnswerAt?.toISOString() ?? null,
      confirmNote: s.confirmNote ?? null,
    }))

    const tasks: TaskDTO[] = tasksRaw.map((t) => ({
      id: t.id,
      studentId: t.studentId,
      studentName: t.student.name,
      studentEmail: t.student.email,
      title: t.title,
      dueDate: t.dueDate?.toISOString() ?? null,
      status: t.status as TaskDTO['status'],
      sentAt: t.sentAt?.toISOString() ?? null,
      sentVia: t.sentVia,
      recurring: t.recurring,
      recurringWeekday: t.recurringWeekday,
      recurringDueDays: t.recurringDueDays,
      parentTaskId: t.parentTaskId,
      remindedAt: t.remindedAt?.toISOString() ?? null,
      reminderCount: t.reminderCount,
      dependsOnTaskId: t.dependsOnTaskId,
      pairId: t.pairId,
      tgSentAt: t.tgSentAt?.toISOString() ?? null,
      timeSpentMin: t.timeSpentMin ?? null,
      timeReportedAt: t.timeReportedAt?.toISOString() ?? null,
      attachments: t.attachments.map((a) => ({ id: a.id, fileName: a.fileName, filePath: a.filePath })),
      createdAt: t.createdAt.toISOString(),
      items: t.items.map((i) => ({ id: i.id, text: i.text, order: i.order, done: i.done, difficulty: i.difficulty, confidence: i.confidence })),
      edits: t.edits.map((e) => ({ id: e.id, summary: e.summary, at: e.at.toISOString() })),
      submission: t.submission
        ? {
            id: t.submission.id,
            taskId: t.submission.taskId,
            driveLink: t.submission.driveLink,
            note: t.submission.note,
            fileName: t.submission.fileName,
            filePath: t.submission.filePath,
            quality: t.submission.quality,
            feedback: t.submission.feedback,
            audioPath: t.submission.audioPath,
            audioName: t.submission.audioName,
            practiceSeconds: t.submission.practiceSeconds,
            feedbackAudioPath: t.submission.feedbackAudioPath,
            feedbackAudioName: t.submission.feedbackAudioName,
            submittedAt: t.submission.submittedAt.toISOString(),
            checkedAt: t.submission.checkedAt?.toISOString() ?? null,
          }
        : null,
    }))

    const data: AppData = {
      students: studentsOut,
      sessions,
      tasks,
      templates: templatesRaw.map((tpl) => ({
        id: tpl.id,
        name: tpl.name,
        items: JSON.parse(tpl.items) as string[],
        createdAt: tpl.createdAt.toISOString(),
      })),
      teachers,
      currentTeacher: teacher,
      settings: {
        teacherName,
        smtpConfigured: Boolean(smtp && smtp.user && smtp.pass),
        smtpFrom: smtp?.from || smtp?.user || null,
        driveConfigured: Boolean(drive && drive.clientId && drive.clientSecret),
        driveConnected: Boolean(drive && drive.refreshToken),
        publicBaseUrl,
        publicBaseUrlRaw,
        telegramConfigured: Boolean(telegram && telegram.botToken),
        telegramBotUsername,
        telegramChannelConfigured: Boolean(telegram && telegram.botToken && telegram.channelChatId),
      },
    }

    return NextResponse.json(data)
  } catch (e) {
    console.error('GET /api/data error', e)
    return NextResponse.json({ error: 'خطا در دریافت داده‌ها' }, { status: 500 })
  }
}
