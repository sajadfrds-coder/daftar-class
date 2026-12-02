import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'
import type { ParentViewData } from '@/lib/types'

/** صفحهٔ والدین — فقط‌خواندنی، با توکن مخصوص والد */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('p') || ''
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400 })

    const student = await db.student.findUnique({
      where: { parentToken: token },
      include: {
        sessions: { orderBy: { date: 'desc' }, take: 20 },
        tasks: { orderBy: { createdAt: 'desc' }, include: { submission: true } },
      },
    })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404 })

    const teacherName = await getTeacherName()
    const heldSessions = student.sessions.filter((s) => s.status !== 'canceled')
    const qualities = student.tasks
      .map((t) => t.submission?.quality)
      .filter((q): q is number => typeof q === 'number')

    const data: ParentViewData = {
      name: student.name,
      level: student.level,
      teacherName,
      stats: {
        sessionCount: heldSessions.length,
        totalHours: Math.round((heldSessions.reduce((sum, s) => sum + s.durationMin, 0) / 60) * 10) / 10,
        canceledCount: student.sessions.filter((s) => s.status === 'canceled').length,
        taskCount: student.tasks.length,
        submittedCount: student.tasks.filter((t) => t.status !== 'pending').length,
        pendingCount: student.tasks.filter((t) => t.status === 'pending').length,
        avgQuality: qualities.length
          ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10
          : null,
      },
      sessions: student.sessions.map((s) => ({
        date: s.date.toISOString(),
        durationMin: s.durationMin,
        topics: s.topics,
        status: s.status,
      })),
      tasks: student.tasks.map((t) => ({
        title: t.title,
        dueDate: t.dueDate?.toISOString() ?? null,
        status: t.status as ParentViewData['tasks'][number]['status'],
        quality: t.submission?.quality ?? null,
        feedback: t.submission?.feedback ?? null,
        submittedAt: t.submission?.submittedAt.toISOString() ?? null,
      })),
    }

    return NextResponse.json(data)
  } catch (e) {
    console.error('GET /api/parent-view error', e)
    return NextResponse.json({ error: 'خطا در دریافت اطلاعات' }, { status: 500 })
  }
}
