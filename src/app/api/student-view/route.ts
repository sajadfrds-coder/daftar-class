import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400 })

    const student = await db.student.findUnique({ where: { token } })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404 })

    const [tasks, teacherName] = await Promise.all([
      db.task.findMany({
        where: { studentId: student.id },
        orderBy: { createdAt: 'desc' },
        include: { items: { orderBy: { order: 'asc' } }, submission: true },
      }),
      getTeacherName(),
    ])

    return NextResponse.json({
      name: student.name,
      level: student.level,
      teacherName,
      tasks: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        dueDate: t.dueDate?.toISOString() ?? null,
        status: t.status,
        sentAt: t.sentAt?.toISOString() ?? null,
        items: t.items.map((i) => ({ id: i.id, text: i.text, order: i.order, done: i.done })),
        submission: t.submission
          ? {
              driveLink: t.submission.driveLink,
              note: t.submission.note,
              fileName: t.submission.fileName,
              submittedAt: t.submission.submittedAt.toISOString(),
              feedback: t.submission.feedback,
              quality: t.submission.quality,
            }
          : null,
      })),
    })
  } catch (e) {
    console.error('GET /api/student-view error', e)
    return NextResponse.json({ error: 'خطا در دریافت اطلاعات' }, { status: 500 })
  }
}
