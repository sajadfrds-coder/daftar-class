import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { seedIfEmpty } from '@/lib/seed'
import { getSmtp, getDrive, getTeacherName, effectivePublicBaseUrl, getPublicBaseUrlRaw } from '@/lib/settings'
import { getTelegram, getBotUsername } from '@/lib/telegram'
import { runMaintenance } from '@/lib/scheduler'
import type { AppData, StudentStats, StudentWithStats, TaskDTO } from '@/lib/types'

export async function GET(request: Request) {
  try {
    await seedIfEmpty()

    // تکالیف هفتگی و یادآوریهای خودکار — اگر زمانبند هنوز فرصت اجرا نداشته باشد
    runMaintenance().catch(() => {})

    const [students, sessionsRaw, tasksRaw, teacherName, smtp, drive, publicBaseUrl, publicBaseUrlRaw, templatesRaw, telegram, telegramBotUsername] = await Promise.all([
      db.student.findMany({
        where: { archived: false },
        orderBy: { createdAt: 'asc' },
        include: { sessions: { orderBy: { date: 'desc' } }, tasks: { include: { items: true, submission: true } } },
      }),
      db.session.findMany({ orderBy: { date: 'desc' }, include: { student: true } }),
      db.task.findMany({ orderBy: { createdAt: 'desc' }, include: { student: true, items: { orderBy: { order: 'asc' } }, submission: true, attachments: true } }),
      getTeacherName(),
      getSmtp(),
      getDrive(),
      effectivePublicBaseUrl(request),
      getPublicBaseUrlRaw(),
      db.taskTemplate.findMany({ orderBy: { createdAt: 'desc' } }),
      getTelegram(),
      getBotUsername(),
    ])

    const studentsOut: StudentWithStats[] = students.map((s) => {
      const qualities = s.tasks
        .map((t) => t.submission?.quality)
        .filter((q): q is number => typeof q === 'number')
      // جلسات لغوشده ساعت تدریس حساب نمیشوند
      const heldSessions = s.sessions.filter((x) => x.status !== 'canceled')
      const stats: StudentStats = {
        totalMin: heldSessions.reduce((sum, x) => sum + x.durationMin, 0),
        sessionCount: heldSessions.length,
        canceledCount: s.sessions.filter((x) => x.status === 'canceled').length,
        taskCount: s.tasks.length,
        submittedCount: s.tasks.filter((t) => t.status === 'submitted').length,
        checkedCount: s.tasks.filter((t) => t.status === 'checked').length,
        pendingCount: s.tasks.filter((t) => t.status === 'pending').length,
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
        stats,
      }
    })

    const sessions = sessionsRaw.map((s) => ({
      id: s.id,
      studentId: s.studentId,
      studentName: s.student.name,
      date: s.date.toISOString(),
      durationMin: s.durationMin,
      topics: s.topics,
      notes: s.notes,
      status: s.status,
      createdAt: s.createdAt.toISOString(),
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
      attachments: t.attachments.map((a) => ({ id: a.id, fileName: a.fileName, filePath: a.filePath })),
      createdAt: t.createdAt.toISOString(),
      items: t.items.map((i) => ({ id: i.id, text: i.text, order: i.order, done: i.done })),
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
      },
    }

    return NextResponse.json(data)
  } catch (e) {
    console.error('GET /api/data error', e)
    return NextResponse.json({ error: 'خطا در دریافت داده‌ها' }, { status: 500 })
  }
}
