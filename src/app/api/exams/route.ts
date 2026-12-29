import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, audit, errorResponse, HttpError } from '@/lib/rbac'
import { newExamToken, EXAM_KIND_LABELS, recordGradeFromAttempt } from '@/lib/exams'
import { sendTelegramHtml } from '@/lib/telegram'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { studentNotifOn } from '@/lib/notif-prefs'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON
import {
  questionDedupKey,
  parsePortablePayload,
  buildExamExport,
  planExamImport,
  portableFilename,
  type PortableExamPayload,
} from '@/lib/question-bank-core'  // دور ۸۴ (بند ۸۴ نقشهٔ راه) — import/export آزمون

/**
 * فاز ۲ — آزمون‌ها:
 *  GET  → فهرست آزمون‌ها + تلاش‌ها (برای استاد)؛ ?export=<id> → خروجیِ قابل‌حملِ آزمون (دور ۸۴)
 *  POST → add | update | delete | set_status | grade_open (تصحیح تشریحی) | import_exam (دور ۸۴)
 */

export async function GET(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)

    // دور ۸۴ — خروجیِ قابل‌حملِ آزمون: فراداده + snapshot سؤال‌ها به ترتیبِ questionIds
    // (تلاش‌ها و نمره‌ها عمداً حمل نمی‌شوند — فایلِ آزمون، نه پروندهٔ اجرای آن)
    const exportId = new URL(request.url).searchParams.get('export')
    if (exportId) {
      const exam = await db.exam.findUnique({ where: { id: exportId } })
      if (!exam || (exam.teacherId && exam.teacherId !== teacher.id)) throw new HttpError(404, 'آزمون پیدا نشد')
      let ids: string[] = []
      try {
        ids = JSON.parse(exam.questionIds || '[]') as string[]
      } catch {
        ids = []
      }
      const qs = ids.length ? await db.question.findMany({ where: { id: { in: ids } } }) : []
      const byId = new Map(qs.map((x) => [x.id, x]))
      const ordered = ids.map((id) => byId.get(id)).filter((x): x is (typeof qs)[number] => !!x)
      const at = new Date()
      const payload = buildExamExport(
        {
          title: exam.title,
          kind: exam.kind,
          level: exam.level,
          durationMin: exam.durationMin,
          shuffle: exam.shuffle,
          showAnswers: exam.showAnswers,
        },
        ordered,
        at
      )
      return new NextResponse(JSON.stringify(payload, null, 2), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(portableFilename('exam', exam.title, at))}`,
          'Cache-Control': 'no-store',
        },
      })
    }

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
    const body = await safeJson<Record<string, any>>(request)
    const action = String(body.action || '')

    if (action === 'add' || action === 'update') {
      const title = String(body.title || '').trim()
      if (!title) throw new HttpError(400, 'عنوان آزمون را بنویس')
      // اپدیت فوق‌سنگین — تکراری‌زدایی + اعتبار سؤال‌ها: قبلاً آی‌دِ تکراری پذیرفته می‌شد
      // و همان سؤال دو بار در مخرج نمره می‌نشست؛ سؤالِ ناموجود هم بی‌صدا رد می‌شد
      const rawIds: string[] = Array.isArray(body.questionIds) ? body.questionIds.map((x: unknown) => String(x)) : []
      const uniqueIds = [...new Set(rawIds)].filter(Boolean)
      if (uniqueIds.length === 0) throw new HttpError(400, 'حداقل یک سؤال انتخاب کن')
      const existCount = await db.question.count({ where: { id: { in: uniqueIds } } })
      if (existCount !== uniqueIds.length) throw new HttpError(400, 'یکی از سؤال‌های انتخابی وجود ندارد — فهرست را تازه کن')
      const questionIds = uniqueIds
      const kind = ['quiz', 'placement', 'survey', 'final'].includes(body.kind) ? body.kind : 'quiz'
      const data = {
        title: title.slice(0, 200),
        kind,
        level: body.level ? String(body.level) : null,
        studentId: body.studentId ? String(body.studentId) : null,
        groupId: body.groupId ? String(body.groupId) : null,
        durationMin: body.durationMin ? Math.max(1, Math.round(Number(body.durationMin))) : null,
        shuffle: Boolean(body.shuffle),
        // اپدیت فوق‌سنگین — پیش‌فرض answer-key مخفی: قبلاً showAnswers پیش‌فرضِ روشن
        // بود و UI هیچ‌وقت نمی‌فرستاد → کلید پاسخ هر آزمون بعد از تحویل لو می‌رفت
        // و با «تلاش دوباره» مقابلِ هم قرار می‌گرفت
        showAnswers: body.showAnswers === true,
        questionIds: JSON.stringify(questionIds),
        levelBands: body.levelBands ? JSON.stringify(body.levelBands) : null,
      }

      if (action === 'add') {
        const exam = await db.exam.create({
          data: { ...data, teacherId: teacher.id, status: String(body.status) === 'draft' ? 'draft' : 'open', token: newExamToken() },
        })
        await audit({ actor: teacher, action: 'exam_add', entity: 'Exam', entityId: exam.id, detail: title })

        // اعلان تلگرامی شاگرد هدف (آزمون آماده است) — اپدیت فوق‌سنگین:
        // ماتریس اعلان‌های شاگرد (کلید 🧪 آزمون‌ها) قبلاً این مسیر را نمی‌پوشید
        if (exam.status === 'open' && exam.studentId) {
          const student = await db.student.findUnique({ where: { id: exam.studentId } })
          if (student?.telegramChatId && studentNotifOn(student, 'exams')) {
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
      // اپدیت فوق‌سنگین — آزمون مشترک بدون مالک فقط با حساب مالک
      if (!existing.teacherId && teacher.role !== 'owner') throw new HttpError(403, 'آزمون مشترک فقط با حساب مالک قابل ویرایش است')
      await db.exam.update({ where: { id }, data })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'set_status') {
      const id = String(body.id || '')
      const status = ['draft', 'open', 'closed'].includes(body.status) ? body.status : 'closed'
      const existing = await db.exam.findUnique({ where: { id } })
      if (!existing || (existing.teacherId && existing.teacherId !== teacher.id)) throw new HttpError(404, 'آزمون پیدا نشد')
      if (!existing.teacherId && teacher.role !== 'owner') throw new HttpError(403, 'آزمون مشترک فقط با حساب مالک قابل تغییر است')
      await db.exam.update({ where: { id }, data: { status } })
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'delete') {
      const id = String(body.id || '')
      const existing = await db.exam.findUnique({ where: { id } })
      if (!existing || (existing.teacherId && existing.teacherId !== teacher.id)) throw new HttpError(404, 'آزمون پیدا نشد')
      if (!existing.teacherId && teacher.role !== 'owner') throw new HttpError(403, 'آزمون مشترک فقط با حساب مالک قابل حذف است')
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
      // اپدیت فوق‌سنگین — نتیجهٔ آزمون هم به ماتریس شاگرد (🧪 آزمون‌ها) احترام می‌گذارد
      if (student?.telegramChatId && studentNotifOn(student, 'exams')) {
        void sendTelegramHtml(
          student.telegramChatId,
          `📊 نمرهٔ آزمون «<b>${attempt.exam.title}</b>»: <b>${score}/100</b>\n${body.feedback ? String(body.feedback).slice(0, 400) : ''}`,
          {}
        ).catch(() => {})
      }
      void kickSync()
      return NextResponse.json({ ok: true })
    }

    if (action === 'import_exam') {
      // دور ۸۴ — ورودِ آزمون از فایلِ تبادلی: سؤال‌های تکراری به بانکِ موجود ارجاع می‌شوند
      // و فقطِ تازه‌ها ساخته می‌شوند؛ آزمونِ واردی همیشه «پیش‌نویس» می‌آید — استاد
      // شاگرد/گروه را خودش می‌چیند و بازش می‌کند (توکنِ تازه هم می‌گیرد؛ تلاش‌ها حمل نمی‌شوند).
      const raw = typeof body.payload === 'string' ? body.payload : ''
      const parsed = parsePortablePayload(raw, 'exam')
      if (!parsed.ok) throw new HttpError(400, parsed.reason)
      const rows = await db.question.findMany({
        where: { OR: [{ teacherId: teacher.id }, { teacherId: null }] },
        select: { id: true, text: true, type: true },
      })
      const keyToId: Record<string, string> = {}
      for (const x of rows) keyToId[questionDedupKey({ text: x.text, type: x.type })] = x.id
      const plan = planExamImport(parsed.value as PortableExamPayload, keyToId)
      if (!plan.ok) throw new HttpError(400, plan.reason)
      const questionIds: string[] = []
      for (const it of plan.value.items) {
        if (it.existingId) {
          questionIds.push(it.existingId)
          continue
        }
        const q = it.question
        const created = await db.question.create({
          data: {
            teacherId: teacher.id,
            category: q.category,
            type: q.type,
            text: q.text,
            options: q.options ? JSON.stringify(q.options) : null,
            answer: q.answer,
            explanation: q.explanation,
            tags: q.tags,
            level: q.level,
          },
        })
        questionIds.push(created.id)
      }
      if (questionIds.length === 0) throw new HttpError(400, 'هیچ سؤالِ معتبری در فایل نیست')
      const exam = await db.exam.create({
        data: {
          teacherId: teacher.id,
          title: plan.value.exam.title,
          kind: plan.value.exam.kind,
          level: plan.value.exam.level,
          durationMin: plan.value.exam.durationMin,
          shuffle: plan.value.exam.shuffle,
          showAnswers: plan.value.exam.showAnswers,
          questionIds: JSON.stringify(questionIds),
          status: 'draft',
          token: newExamToken(),
        },
      })
      await audit({
        actor: teacher,
        action: 'exam_import',
        entity: 'Exam',
        entityId: exam.id,
        detail: `${exam.title} — ${questionIds.length} سؤال (${plan.value.createdCount} تازه، ${plan.value.duplicateCount} ارجاع به موجود)`,
      })
      void kickSync()
      return NextResponse.json({
        ok: true,
        examId: exam.id,
        token: exam.token,
        createdQuestions: plan.value.createdCount,
        reusedQuestions: questionIds.length - plan.value.createdCount,
        skippedDuplicates: plan.value.duplicateCount,
      })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
