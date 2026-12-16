import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, audit, errorResponse, HttpError } from '@/lib/rbac'
import { newExamToken, EXAM_KIND_LABELS, recordGradeFromAttempt } from '@/lib/exams'
import { sendTelegramHtml } from '@/lib/telegram'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل

/**
 * فاز ۲ — آزمون‌ها:
 *  GET  → فهرست آزمون‌ها + تلاش‌ها (برای استاد)
 *  POST → add | update | delete | set_status | grade_open (تصحیح تشریحی)
 */

export async function GET(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)

    const [exams, attempts, students, questions] = await Promise.all([
      db.exam.findMany({
        where: { OR: [{ teacherId: teacher.id }, { teacherId: null }] },
        orderBy: { createdAt: 'desc' },
        include: { attempts: { orderBy: { startedAt: 'desc' }, take: 50 } },
      }),
      db.examAttempt.findMany({
        where: { exam: { OR: [{ teacherId: teacher.id }, { teacherId: null }] } },
        orderBy: { startedAt: 'desc' },
        take: 200,
        include: { exam: { select: { title: true } } },
      }),
      db.student.findMany({ where: { archived: false, teacherId: teacher.id }, select: { id: true, name: true } }),
      db.question.count({ where: { OR: [{ teacherId: teacher.id }, { teacherId: null }] } }),
    ])

    const studentName = new Map(students.map((s) => [s.id, s.name]))

    return NextResponse.json(
      {
        students: students.map((s) => ({ id: s.id, name: s.name })),
        questionCount: questions,
        exams: exams.map((x) => ({
          id: x.id,
          title: x.title,
          kind: x.kind,
          kindLabel: EXAM_KIND_LABELS[x.kind] || x.kind,
          level: x.level,
          status: x.status,
          studentId: x.studentId,
          studentName: x.studentId ? studentName.get(x.studentId) || '—' : null,
          groupId: x.groupId,
          durationMin: x.durationMin,
          shuffle: x.shuffle,
          showAnswers: x.showAnswers,
          questionCount: JSON.parse(x.questionIds || '[]').length,
          attemptCount: x.attempts.length,
          token: x.token,
          createdAt: x.createdAt.toISOString(),
          attempts: x.attempts.map((a) => ({
            id: a.id,
            studentName: studentName.get(a.studentId) || '—',
            score: a.score,
            autoScore: a.autoScore,
            suggestedLevel: a.suggestedLevel,
            feedback: a.feedback,
            finishedAt: a.finishedAt?.toISOString() ?? null,
          })),
        })),
        recentAttempts: attempts.map((a) => ({
          id: a.id,
          examTitle: a.exam.title,
          studentName: studentName.get(a.studentId) || '—',
          score: a.score,
          finishedAt: a.finishedAt?.toISOString() ?? null,
        })),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')
    const body = await request.json()
    const action = String(body.action || '')

    if (action === 'add' || action === 'update') {
      const title = String(body.title || '').trim()
      if (!title) throw new HttpError(400, 'عنوان آزمون را بنویس')
      const questionIds = Array.isArray(body.questionIds) ? body.questionIds.map(String) : []
      if (questionIds.length === 0) throw new HttpError(400, 'حداقل یک سؤال انتخاب کن')
      const kind = ['quiz', 'placement', 'survey', 'final'].includes(body.kind) ? body.kind : 'quiz'
      const data = {
        title: title.slice(0, 200),
        kind,
        level: body.level ? String(body.level) : null,
        studentId: body.studentId ? String(body.studentId) : null,
        groupId: body.groupId ? String(body.groupId) : null,
        durationMin: body.durationMin ? Math.max(1, Math.round(Number(body.durationMin))) : null,
        shuffle: Boolean(body.shuffle),
        showAnswers: body.showAnswers !== false,
        questionIds: JSON.stringify(questionIds),
        levelBands: body.levelBands ? JSON.stringify(body.levelBands) : null,
      }

      if (action === 'add') {
        const exam = await db.exam.create({
          data: { ...data, teacherId: teacher.id, status: String(body.status) === 'draft' ? 'draft' : 'open', token: newExamToken() },
        })
        await audit({ actor: teacher, action: 'exam_add', entity: 'Exam', entityId: exam.id, detail: title })

        // اعلان تلگرامی شاگرد هدف (آزمون آماده است)
        if (exam.status === 'open' && exam.studentId) {
          const student = await db.student.findUnique({ where: { id: exam.studentId } })
          if (student?.telegramChatId) {
            void sendTelegramHtml(
              student.telegramChatId,
              `📝 <b>آزمون جدید: ${title}</b>\n${exam.durationMin ? `⏱ ${exam.durationMin} دقیقه\n` : ''}از پنل شخصی‌ات شروعش کن — بخش «آزمون‌ها».`,
              {}
            ).catch(() => {})
          }
        }
        void kickSync()
        return NextResponse.json({ ok: true, id: exam.id, token: exam.token })
      }

      const id = String(body.id || '')
      const existing = await db.exam.findUnique({ where: { id } })
      if (!existing || (existing.teacherId && existing.teacherId !== teacher.id)) throw new HttpError(404, 'آزمون پیدا نشد')
      await db.exam.update({ where: { id }, data })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'set_status') {
      const id = String(body.id || '')
      const status = ['draft', 'open', 'closed'].includes(body.status) ? body.status : 'closed'
      const existing = await db.exam.findUnique({ where: { id } })
      if (!existing || (existing.teacherId && existing.teacherId !== teacher.id)) throw new HttpError(404, 'آزمون پیدا نشد')
      await db.exam.update({ where: { id }, data: { status } })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'delete') {
      const id = String(body.id || '')
      const existing = await db.exam.findUnique({ where: { id } })
      if (!existing || (existing.teacherId && existing.teacherId !== teacher.id)) throw new HttpError(404, 'آزمون پیدا نشد')
      const atts = await db.examAttempt.findMany({ where: { examId: id }, select: { id: true } })
      await entomb('exams', [id])
      await entomb('attempts', atts.map((r) => r.id))
      await db.exam.delete({ where: { id } })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    // تصحیح نهایی تلاش (نمرهٔ تشریحی را استاد وارد می‌کند)
    if (action === 'grade_attempt') {
      const id = String(body.id || '')
      const attempt = await db.examAttempt.findUnique({ where: { id }, include: { exam: true } })
      if (!attempt || (attempt.exam.teacherId && attempt.exam.teacherId !== teacher.id)) throw new HttpError(404, 'تلاش پیدا نشد')
      const score = Math.max(0, Math.min(100, Number(body.score) || 0))
      await db.examAttempt.update({
        where: { id },
        data: { score, feedback: body.feedback ? String(body.feedback).slice(0, 2000) : null, finishedAt: attempt.finishedAt ?? new Date() },
      })
      // نمرهٔ ۲۰ حدودی هم در دفتر نمرات
      if (body.recordGrade !== false) {
        // دور ۱۴ — با شناسهٔ تلاش: تصحیح تکراری استاد ردیف تازه نمی‌سازد
        await recordGradeFromAttempt(attempt.studentId, attempt.exam.title, score, 'exam', attempt.id)
      }
      const student = await db.student.findUnique({ where: { id: attempt.studentId } })
      if (student?.telegramChatId) {
        void sendTelegramHtml(
          student.telegramChatId,
          `📊 نمرهٔ آزمون «<b>${attempt.exam.title}</b>»: <b>${score}/100</b>\n${body.feedback ? String(body.feedback).slice(0, 400) : ''}`,
          {}
        ).catch(() => {})
      }
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
