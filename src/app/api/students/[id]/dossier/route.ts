import { teacherOnly, teacherContext, HttpError, errorResponse } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { GRADE_KIND_LABELS } from '@/lib/exams'

/**
 * پروندهٔ جامع زبان‌آموز (Student 360) — همهٔ ابعاد یک شاگرد در یک پاسخ:
 *   ثبت‌نام/سطح/وضعیت آموزشی، جلسات + حضور، تکالیف + تاریخچهٔ تحویل،
 *   نمرات، پرداخت‌ها و بسته‌ها، گفتگوهای AI، یادداشت‌ها و متن‌های روزانه.
 * GET /api/students/[id]/dossier
 */

const DAY = 24 * 3600 * 1000

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    const { id } = await params

    const student = await db.student.findUnique({ where: { id } })
    if (!student) throw new HttpError(404, 'شاگرد پیدا نشد')
    // قلمرو استاد (الگوی مسیر نمرات): شاگردِ استادِ دیگر مطلقاً پنهان است
    if (student.teacherId && student.teacherId !== teacher.id) throw new HttpError(404, 'شاگرد پیدا نشد')

    const [
      sessions,
      tasks,
      grades,
      payments,
      packages,
      notes,
      conversations,
      dailyTexts,
      examAttempts,
    ] = await Promise.all([
      db.session.findMany({
        where: { studentId: id },
        orderBy: { date: 'desc' },
        take: 120,
        include: { feedback: { select: { rating: true, comment: true } } },
      }),
      db.task.findMany({
        where: { studentId: id },
        orderBy: { createdAt: 'desc' },
        take: 60,
        include: {
          items: { orderBy: { order: 'asc' }, select: { id: true, text: true, done: true, difficulty: true, confidence: true } },
          submission: true,
          history: { orderBy: { createdAt: 'desc' }, take: 20 },
        },
      }),
      db.gradeEntry.findMany({ where: { studentId: id }, orderBy: { at: 'desc' }, take: 100 }),
      db.payment.findMany({ where: { studentId: id }, orderBy: { createdAt: 'desc' }, take: 100 }),
      db.package.findMany({ where: { studentId: id }, orderBy: { purchasedAt: 'desc' }, take: 50 }),
      db.studentNote.findMany({ where: { studentId: id }, orderBy: { createdAt: 'desc' }, take: 50 }),
      db.aIConversation.findMany({
        where: { studentId: id },
        orderBy: { at: 'desc' },
        take: 30,
        select: { id: true, role: true, mode: true, content: true, at: true, chatId: true },
      }),
      db.dailyText.findMany({
        where: { studentId: id },
        orderBy: { at: 'desc' },
        take: 10,
        select: { id: true, content: true, aiScore: true, status: true, at: true },
      }),
      db.examAttempt.findMany({
        where: { studentId: id, finishedAt: { not: null } },
        orderBy: { finishedAt: 'desc' },
        take: 20,
        include: { exam: { select: { title: true, kind: true } } },
      }),
    ])

    // ——— محاسبات خلاصه ———
    const now = new Date()
    const held = sessions.filter((s) => s.status !== 'canceled')
    const marked = sessions.filter((s) => s.attendance)
    const present = sessions.filter((s) => s.attendance === 'present')
    const late = sessions.filter((s) => s.attendance === 'late')
    const absent = sessions.filter((s) => s.attendance === 'absent')
    const excused = sessions.filter((s) => s.attendance === 'excused')
    const attendanceRate = marked.length > 0
      ? Math.round(((present.length + late.length) / marked.length) * 100)
      : null
    const lastSession = held[0] ?? null
    const daysSinceLastSession = lastSession
      ? Math.floor((now.getTime() - lastSession.date.getTime()) / DAY)
      : null

    const totalPaid = payments
      .filter((p) => p.status === 'approved')
      .reduce((sum, p) => sum + p.amount, 0)
    const activePackages = packages.filter((p) => p.status === 'active')
    const remainingSessions = activePackages.reduce((sum, p) => sum + Math.max(0, p.sessionsCount - p.usedCount), 0)

    const gradeEntries = grades.map((g) => ({
      id: g.id,
      title: g.title,
      score: g.score,
      maxScore: g.maxScore,
      kind: g.kind,
      kindLabel: GRADE_KIND_LABELS[g.kind] || g.kind,
      note: g.note,
      at: g.at.toISOString(),
    }))
    const avgGradePercent = gradeEntries.length > 0
      ? Math.round(
          (gradeEntries.reduce((sum, g) => sum + (g.maxScore > 0 ? g.score / g.maxScore : 0), 0) /
            gradeEntries.length) * 100
        )
      : null

    const checkedTasks = tasks.filter((t) => t.status === 'checked')
    const avgQuality = checkedTasks.length > 0
      ? Number(
          (
            checkedTasks
              .map((t) => t.submission?.quality)
              .filter((q): q is number => typeof q === 'number')
              .reduce((s, q) => s + q, 0) / checkedTasks.length
          ).toFixed(1)
        )
      : null

    return NextResponse.json({
      student: {
        id: student.id,
        name: student.name,
        email: student.email,
        level: student.level,
        status: student.status,
        notes: student.notes,
        goal: student.goal,
        materials: student.materials,
        tags: student.tags,
        learningStyle: student.learningStyle,
        createdAt: student.createdAt.toISOString(),
        telegramChatId: student.telegramChatId,
        parentEmail: student.parentEmail,
        photoPath: student.photoPath,
        xp: student.xp,
      },
      stats: {
        sessionCount: sessions.length,
        heldCount: held.length,
        canceledCount: sessions.filter((s) => s.status === 'canceled').length,
        makeupCount: sessions.filter((s) => s.status === 'makeup').length,
        totalMinutes: held.reduce((sum, s) => sum + s.durationMin, 0),
        markedCount: marked.length,
        presentCount: present.length,
        lateCount: late.length,
        absentCount: absent.length,
        excusedCount: excused.length,
        attendanceRate,
        lastSessionAt: lastSession?.date.toISOString() ?? null,
        daysSinceLastSession,
        taskCount: tasks.length,
        pendingTasks: tasks.filter((t) => t.status === 'pending').length,
        submittedTasks: tasks.filter((t) => t.status === 'submitted').length,
        checkedTasks: checkedTasks.length,
        avgQuality,
        gradeCount: gradeEntries.length,
        avgGradePercent,
        totalPaid,
        remainingSessions,
        examCount: examAttempts.length,
        dailyTextCount: dailyTexts.length,
      },
      sessions: sessions.map((s) => ({
        id: s.id,
        date: s.date.toISOString(),
        durationMin: s.durationMin,
        topics: s.topics,
        notes: s.notes,
        status: s.status,
        attendance: s.attendance,
        lateMin: s.lateMin,
        attendanceNote: s.attendanceNote,
        substituteName: s.substituteName,
        makeupForId: s.makeupForId,
        groupId: s.groupId,
        confirmStatus: s.confirmStatus,
        confirmNote: s.confirmNote,
        rating: s.feedback?.rating ?? null,
      })),
      tasks: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        dueDate: t.dueDate?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString(),
        items: t.items,
        submission: t.submission
          ? {
              attemptNo: t.submission.attemptNo,
              note: t.submission.note,
              fileName: t.submission.fileName,
              driveLink: t.submission.driveLink,
              quality: t.submission.quality,
              feedback: t.submission.feedback,
              submittedAt: t.submission.submittedAt.toISOString(),
              checkedAt: t.submission.checkedAt?.toISOString() ?? null,
            }
          : null,
        history: t.history.map((h) => ({
          id: h.id,
          attemptNo: h.attemptNo,
          note: h.note,
          fileName: h.fileName,
          driveLink: h.driveLink,
          audioName: h.audioName,
          at: h.createdAt.toISOString(),
        })),
      })),
      grades: gradeEntries,
      payments: payments.map((p) => ({
        id: p.id,
        amount: p.amount,
        kind: p.kind,
        method: p.method,
        status: p.status,
        note: p.note,
        paidAt: p.paidAt?.toISOString() ?? null,
        createdAt: p.createdAt.toISOString(),
      })),
      packages: packages.map((p) => ({
        id: p.id,
        title: p.title,
        sessionsCount: p.sessionsCount,
        usedCount: p.usedCount,
        price: p.price,
        status: p.status,
        purchasedAt: p.purchasedAt.toISOString(),
        expiresAt: p.expiresAt?.toISOString() ?? null,
      })),
      notes: notes.map((n) => ({ id: n.id, text: n.text, at: n.createdAt.toISOString() })),
      conversations: conversations.reverse().map((c) => ({
        id: c.id,
        role: c.role,
        mode: c.mode,
        content: c.content,
        at: c.at.toISOString(),
      })),
      dailyTexts: dailyTexts.map((d) => ({
        id: d.id,
        content: d.content,
        aiScore: d.aiScore,
        status: d.status,
        at: d.at.toISOString(),
      })),
      exams: examAttempts.map((a) => ({
        id: a.id,
        title: a.exam.title,
        kind: a.exam.kind,
        score: a.score,
        autoScore: a.autoScore,
        suggestedLevel: a.suggestedLevel,
        finishedAt: a.finishedAt?.toISOString() ?? null,
      })),
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return errorResponse(e)
  }
}
