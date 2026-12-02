import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'
import { getTelegram, getBotUsername } from '@/lib/telegram'
import { persianMonthStart } from '@/lib/jalali'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400 })

    const student = await db.student.findUnique({ where: { token } })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404 })

    const [tasks, teacherName, telegram, telegramBotUsername] = await Promise.all([
      db.task.findMany({
        where: { studentId: student.id },
        orderBy: { createdAt: 'desc' },
        include: { items: { orderBy: { order: 'asc' } }, submission: true, attachments: true },
      }),
      getTeacherName(),
      getTelegram(),
      getTelegram().then(() => getBotUsername()).catch(() => null),
    ])

    // پیوستهای تکلیف مادر برای نسخههای هفتگی هم نمایش داده میشود
    const parentIds = [...new Set(tasks.map((t) => t.parentTaskId).filter(Boolean) as string[])]
    const parentAttachments = parentIds.length
      ? await db.taskAttachment.findMany({ where: { taskId: { in: parentIds } } })
      : []
    const attMap = new Map(parentAttachments.map((a) => [a.taskId, a]))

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

    return NextResponse.json({
      name: student.name,
      level: student.level,
      teacherName,
      photoPath: student.photoPath,
      monthlyGoalMinutes: student.monthlyGoalMinutes,
      monthPracticeMinutes,
      telegramBotUsername,
      telegramConnected: Boolean(student.telegramChatId),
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
          items: t.items.map((i) => ({
            id: i.id,
            text: i.text,
            order: i.order,
            done: i.done,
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
