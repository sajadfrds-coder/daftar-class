import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل
import { HttpError } from '@/lib/rbac'
import { safeJson } from '@/lib/request-guard'
import { gradeAttempt, suggestLevel, recordGradeFromAttempt, examAttemptExpired, MAX_EXAM_ATTEMPTS } from '@/lib/exams'
import { notifyTeacher, sendTelegramHtml, escapeTelegramHtml } from '@/lib/telegram'
import { studentNotifOn } from '@/lib/notif-prefs'

// دور ۴۲ — GET توکن‌محور (پنل شاگرد بدون ورود): بدون no-store در Next 16
// کش‌پذیر است و cache اشتراکی (CDN/مرورگر) دادهٔ شاگرد دیگر را نشت می‌دهد —
// همان کلاس دور ۴۲ auth؛ الگوی NO_STORE از student-view.
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

/**
 * فاز ۲ — اجرای آزمون توسط شاگرد (لینک شخصی):
 *  GET ?s=token            → فهرست آزمون‌های باز برای این شاگرد
 *  GET ?s=token&exam=ID    → شروع آزمون (سؤال‌ها بدون پاسخ)
 *  POST { s, attemptId, answers } → تحویل + تصحیح خودکار + نمره
 *
 * سؤال‌های تشریحی پس از تحویل، در پس‌زمینه با هوش مصنوعی تصحیح می‌شوند؛
 * نمرهٔ نهایی و بازخورد وقتی آماده شد به شاگرد و استاد تلگرام می‌رود.
 */

function shuffleArray<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    const examId = searchParams.get('exam') || ''
    const student = await db.student.findUnique({ where: { token } })
    if (!student) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 404, headers: NO_STORE })

    // ——— فهرست آزمون‌ها ———
    if (!examId) {
      const exams = await db.exam.findMany({
        where: { status: 'open', OR: [{ studentId: student.id }, { studentId: null }] },
        orderBy: { createdAt: 'desc' },
        include: { attempts: { where: { studentId: student.id }, orderBy: { startedAt: 'desc' } } },
      })
      return NextResponse.json({
        exams: exams.map((x) => {
          const ids = JSON.parse(x.questionIds || '[]') as string[]
          const finished = x.attempts.find((a) => a.finishedAt)
          return {
            id: x.id,
            title: x.title,
            kind: x.kind,
            level: x.level,
            durationMin: x.durationMin,
            questionCount: ids.length,
            bestScore: x.attempts.reduce<number | null>(
              (best, a) => (a.score != null && (best == null || a.score > best) ? a.score : best),
              null
            ),
            finished: Boolean(finished),
            startedAt: x.attempts[0]?.startedAt.toISOString() ?? null,
          }
        }),
      }, { headers: NO_STORE })
    }

    // ——— شروع آزمون ———
    const exam = await db.exam.findUnique({ where: { id: examId } })
    if (!exam || exam.status !== 'open') return NextResponse.json({ error: 'آزمون در دسترس نیست' }, { status: 404, headers: NO_STORE })
    if (exam.studentId && exam.studentId !== student.id) {
      return NextResponse.json({ error: 'این آزمون برای تو نیست' }, { status: 403, headers: NO_STORE })
    }

    const ids = JSON.parse(exam.questionIds || '[]') as string[]
    const questionsRaw = await db.question.findMany({ where: { id: { in: ids } } })
    const byId = new Map(questionsRaw.map((q) => [q.id, q]))
    let ordered = ids.map((id) => byId.get(id)).filter(Boolean) as typeof questionsRaw
    if (exam.shuffle) ordered = shuffleArray(ordered)

    // تلاش قبلی؟ (ادامه یا دوباره)
    const prev = await db.examAttempt.findFirst({
      where: { examId: exam.id, studentId: student.id, finishedAt: null },
      orderBy: { startedAt: 'desc' },
    })
    // ——— فاز ۲ (دور ۵۷) — مدت آزمون سمت سرور ———
    // تایمرِ مرورگر قابل دورزدن است؛ معیارِ سرور مهرِ زمانِ شروعِ تلاش است.
    // تلاشِ منقضی دیگر سؤال نمی‌دهد و همان لحظه بسته می‌شود (تا رکوردِ نیمه‌کاره
    // شاگرد را روی تحویلِ مجدد قفل نکند).
    if (prev && examAttemptExpired(exam.durationMin, prev.startedAt)) {
      await db.examAttempt
        .updateMany({ where: { id: prev.id, finishedAt: null }, data: { finishedAt: new Date() } })
        .catch(() => {})
      return NextResponse.json(
        { error: 'زمان این آزمون تمام شده بود و تلاشِ نیمه‌کاره بسته شد — اگر تلاشِ دیگری برایت مانده، آزمون از ابتدا شروع می‌شود.' },
        { status: 403, headers: NO_STORE }
      )
    }
    // ——— فاز ۲ (دور ۵۷) — سقف تلاش مجدد ———
    // پیش از این شاگرد می‌توانست بی‌نهایت بار آزمون را از اول بگیرد.
    if (!prev) {
      const attemptsSoFar = await db.examAttempt.count({ where: { examId: exam.id, studentId: student.id } })
      if (attemptsSoFar >= MAX_EXAM_ATTEMPTS) {
        return NextResponse.json(
          { error: `حداکثر ${MAX_EXAM_ATTEMPTS} تلاش برای این آزمون ثبت شده — از استادت بخواه تلاش تازه باز کند.` },
          { status: 403, headers: NO_STORE }
        )
      }
    }
    const attempt =
      prev ??
      (await db.examAttempt.create({ data: { examId: exam.id, studentId: student.id } }))

    // پاسخ‌ها هرگز به کلاینت نمی‌روند
    return NextResponse.json({
      attemptId: attempt.id,
      title: exam.title,
      kind: exam.kind,
      level: exam.level,
      durationMin: exam.durationMin,
      questions: ordered.map((q) => ({
        id: q.id,
        type: q.type,
        text: q.text,
        options: q.options ? (JSON.parse(q.options) as string[]) : null,
        audioPath: q.audioPath,
      })),
    }, { headers: NO_STORE })
  } catch (e) {
    console.error('GET /api/exams/take error', e)
    return NextResponse.json({ error: 'خطا در دریافت آزمون' }, { status: 500, headers: NO_STORE })
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    // مرحلهٔ ۱: سقف حجم بدنه (پاسخ‌های تشریحی تا ۲۵۶KB کافی است)
    const body = await safeJson(request, 256_000)
    const token = String(body.s || '')
    const attemptId = String(body.attemptId || '')
    const student = await db.student.findUnique({ where: { token } })
    if (!student) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 404, headers: NO_STORE })

    const attempt = await db.examAttempt.findUnique({ where: { id: attemptId }, include: { exam: true } })
    if (!attempt || attempt.studentId !== student.id) {
      return NextResponse.json({ error: 'تلاش آزمون پیدا نشد' }, { status: 404, headers: NO_STORE })
    }
    if (attempt.finishedAt) return NextResponse.json({ error: 'این آزمون را قبلاً تحویل داده‌ای' }, { status: 400, headers: NO_STORE })
    if (attempt.exam.status !== 'open') return NextResponse.json({ error: 'آزمون بسته شده است' }, { status: 400, headers: NO_STORE })
    // ——— فاز ۲ (دور ۵۷) — تقلب زمانی بسته شد: تحویلِ بعد از سپری‌شدن مدتِ آزمون ———
    // سمت سرور (مهرِ زمانِ شروع) رد می‌شود؛ مهلت ۶۰ ثانیه‌ای تأخیر شبکه را می‌پوشاند.
    if (examAttemptExpired(attempt.exam.durationMin, attempt.startedAt)) {
      // بستنِ اتمیک همان قفلِ دور ۶ — تحویلِ دیرهنگام تلاش را مصرف می‌کند
      await db.examAttempt.updateMany({ where: { id: attemptId, finishedAt: null }, data: { finishedAt: new Date() } }).catch(() => {})
      return NextResponse.json(
        { error: 'زمان این آزمون تمام شده بود — این تحویل پذیرفته نشد.' },
        { status: 403, headers: NO_STORE }
      )
    }

    const ids = JSON.parse(attempt.exam.questionIds || '[]') as string[]
    const questionsRaw = await db.question.findMany({ where: { id: { in: ids } } })
    const byId = new Map(questionsRaw.map((q) => [q.id, q]))
    const ordered = ids.map((id) => byId.get(id)).filter(Boolean) as typeof questionsRaw

    const given = (body.answers && typeof body.answers === 'object' ? body.answers : {}) as Record<string, string>
    const { answered, autoScore, objectiveCount } = gradeAttempt(ordered, given)
    const suggested = autoScore != null ? suggestLevel(autoScore, attempt.exam.levelBands) : null

    // دور ۶ — تصاحب اتمیک (رفع TOCTOU): گاردِ finishedAt بالا بین «خواندن» و
    // «نوشتن» شکاف داشت — دو POST همزمان (دکمهٔ دستی + اتحو-تحویلِ تایمر، یا
    // دابل‌کلیک) هر دو رد می‌شدند، هر دو نمره می‌ساختند و دو اعلان به استاد
    // می‌رفت. حالا خودِ UPDATE شرطِ «هنوز تحویل‌نشده» را اتمیک چک می‌کند —
    // فقط اولین POST برنده است؛ بازندگان پیامِ «قبلاً تحویل داده‌ای» می‌گیرند.
    const claimed = await db.examAttempt.updateMany({
      where: { id: attemptId, finishedAt: null },
      data: { finishedAt: new Date() },
    })
    if (claimed.count === 0) {
      return NextResponse.json({ error: 'این آزمون را قبلاً تحویل داده‌ای' }, { status: 400, headers: NO_STORE })
    }

    await db.examAttempt.update({
      where: { id: attemptId },
      data: {
        answers: JSON.stringify(given),
        autoScore,
        score: autoScore,
        suggestedLevel: suggested,
      },
    })

    if (autoScore != null && attempt.exam.kind !== 'survey') {
      // دور ۱۴ — شناسهٔ تلاش پاس می‌شود تا نمرهٔ AI/استاد روی «همان ردیف» بنشیند نه ردیف تازه
      // اپدیت فوق‌سنگین — آزمون نظرسنجی دیگر در کارنامهٔ ۲۰-مهره ثبت نمی‌شود
      await recordGradeFromAttempt(student.id, attempt.exam.title, autoScore, attempt.exam.kind === 'placement' ? 'quiz' : 'exam', attemptId)
    }

    // اعلان استاد
    void notifyTeacher(
      `📊 <b>آزمون تحویل شد</b>\n${escapeTelegramHtml(student.name)} — «${escapeTelegramHtml(attempt.exam.title)}»${autoScore != null ? `\nنمرهٔ خودکار: <b>${autoScore}/100</b>` : '\n(تشریحی — منتظر تصحیح تو)'}`
    ).catch(() => {})

    // اعلان تلگرامی شاگرد — اپدیت فوق‌سنگین: ماتریس شاگرد (🧪 آزمون‌ها)
    if (student.telegramChatId && studentNotifOn(student, 'exams')) {
      void sendTelegramHtml(
        student.telegramChatId,
        autoScore != null
          ? `📊 آزمون «<b>${escapeTelegramHtml(attempt.exam.title)}</b>» تحویل شد.\nنمرهٔ خودکار: <b>${autoScore}/100</b> 🎉`
          : `📊 آزمون «<b>${escapeTelegramHtml(attempt.exam.title)}</b>» تحویل شد — نتیجه بعد از تصحیح استاد می‌آید.`,
        {}
      ).catch(() => {})
    }

    // ——— تصحیح هوشمند سؤال‌های تشریحی (پس‌زمینه — شاگرد معطل نمی‌ماند) ———
    // اپدیت فوق‌سنگین — مخرجِ نمره «همهٔ» سؤال‌های تشریحی است نه فقط پاسخ‌داده‌ها:
    // قبلاً شاگردی که از ۱۰ سؤال تشریحی فقط ۱ یکی را بی‌نقص می‌نوشت نمرهٔ ~۱۰۰ می‌گرفت؛
    // objectiveCount هم از خروجی gradeAttempt می‌آید (شمارشِ پاسخ‌دار) نه از نوعِ سؤال
    const openAll = ordered.filter((q) => q.type === 'open')
    const openAnswered = openAll.filter((q) => (given[q.id] ?? '').toString().trim().length > 0)
    if (openAll.length > 0) {
      void aiGradeOpenQuestions({
        attemptId,
        studentId: student.id,
        studentName: student.name,
        studentChatId: student.telegramChatId,
        examTitle: attempt.exam.title,
        examKind: attempt.exam.kind,
        levelBands: attempt.exam.levelBands,
        objectiveRight: autoScore != null && objectiveCount > 0
          ? Math.round((autoScore / 100) * objectiveCount)
          : null,
        objectiveCount,
        openCount: openAll.length,
        questions: openAnswered.map((q) => ({
          id: q.id,
          text: q.text,
          answer: q.answer,
          given: (given[q.id] ?? '').toString().slice(0, 2000),
        })),
      }).catch((e) => console.warn('[ai grade open]', e))
    }

    void kickSync() // سینک فوری: نتیجهٔ آزمون شاگرد همان لحظه به پنل استاد می‌رسد
    return NextResponse.json({
      ok: true,
      autoScore,
      suggestedLevel: suggested,
      // اگر استاد اجازه داده، پاسخ‌های درست بعد از تحویل نمایش داده می‌شوند
      review: attempt.exam.showAnswers
        ? answered.map((a) => ({
            id: a.id,
            correct: a.correct,
            answer: a.answer,
            given: a.given,
            explanation: a.explanation,
            type: a.type,
            options: a.options,
          }))
        : null,
    }, { headers: NO_STORE })
  } catch (e) {
    if (e instanceof HttpError) {
      return NextResponse.json({ error: e.message }, { status: e.status })
    }
    console.error('POST /api/exams/take error', e)
    return NextResponse.json({ error: 'خطا در تحویل آزمون' }, { status: 500, headers: NO_STORE })
  }
}

/**
 * تصحیح هوشمند سؤال‌های تشریحی در پس‌زمینه:
 *  ۱) هر پاسخ تشریحی با AI نمره (۰-۱۰۰) و بازخورد می‌گیرد
 *  ۲) نمرهٔ نهایی = میانگین وزنی سؤال‌های خودکار + تشریحی
 *  ۳) نتیجه در تلاش آزمون ثبت و به شاگرد و استاد تلگرام می‌رود
 */
async function aiGradeOpenQuestions(opts: {
  attemptId: string
  studentId: string
  studentName: string
  studentChatId: string | null
  examTitle: string
  examKind: string
  levelBands: string | null
  objectiveRight: number | null
  objectiveCount: number
  openCount: number
  questions: { id: string; text: string; answer: string | null; given: string }[]
}): Promise<void> {
  const { gradeOpenAnswer } = await import('@/lib/ai')
  const studentRow = await db.student.findUnique({ where: { id: opts.studentId }, select: { level: true, notifPrefs: true } })
  const level = studentRow?.level || 'A2'
  // اپدیت فوق‌سنگین — نتیجهٔ تصحیح AI هم به ماتریس شاگرد (🧪 آزمون‌ها) احترام می‌گذارد
  const examPrefOn = studentRow ? studentNotifOn(studentRow, 'exams') : true

  const results: { score: number; feedback: string }[] = []
  for (const q of opts.questions.slice(0, 8)) {
    try {
      const r = await gradeOpenAnswer(q.text, q.answer || '', q.given, level, null, opts.studentId)
      if (typeof r.data.score === 'number') {
        results.push({ score: Math.max(0, Math.min(100, r.data.score)), feedback: r.data.feedback || '' })
      }
    } catch {
      /* سؤال بعدی ادامه می‌یابد */
    }
  }
  if (results.length === 0) return

  // ترکیب نمرهٔ خودکار و تشریحی (وزن مساوی برای هر سؤال)
  // اپدیت فوق‌سنگین — مخرج = همهٔ سؤال‌های تشریحی (openCount): پاسخ‌نداده = صفر؛
  // سؤال‌های بعد از سقف ۸تایی AI هم صفر حساب می‌شوند نه اینکه از مخرج حذف شوند
  let finalScore: number
  if (opts.objectiveRight != null && opts.objectiveCount > 0) {
    const total = opts.objectiveCount + opts.openCount
    finalScore = Math.round(((opts.objectiveRight + results.reduce((a, r) => a + r.score / 100, 0)) / total) * 1000) / 10
  } else {
    finalScore = Math.round((results.reduce((a, r) => a + r.score / 100, 0) / Math.max(1, opts.openCount)) * 1000) / 10
  }

  const feedbackText = results
    .map((r, i) => `سؤال ${i + 1}: ${r.score}/100 — ${r.feedback}`)
    .join('\n')
    .slice(0, 1500)

  const { suggestLevel: levelOf } = await import('@/lib/exams')
  const suggested = levelOf(finalScore, opts.levelBands)

  // دور ۱۴ — اگر استاد در فاصلهٔ تحویل تا پایانِ تصحیح AI دستی نمره داده،
  // دستِ AI برنده نمی‌شود: فقط وقتی می‌نویسیم که نمره از لحظهٔ تحویل
  // دست‌نخورده مانده باشد (score === autoScore). این گارد اجرای دوبارهٔ AI
  // (idempotency) و تصادم با نمرهٔ دستی را هم می‌بندد.
  const fresh = await db.examAttempt.findUnique({
    where: { id: opts.attemptId },
    select: { score: true, autoScore: true },
  })
  if (!fresh || fresh.score !== fresh.autoScore) {
    console.log('[ai grade open] نمره از تحویل تغییر کرده (دست استاد یا تصحیح قبلی) — بازنویسی AI رد شد')
    return
  }

  await db.examAttempt.update({
    where: { id: opts.attemptId },
    data: {
      score: finalScore,
      feedback: `🤖 تصحیح هوشمند تشریحی:\n${feedbackText}`,
      suggestedLevel: suggested,
    },
  })
  // نظرسنجی‌ها به کارنامهٔ ۲۰-مهره راه ندارند
  if (opts.examKind !== 'survey') {
    await recordGradeFromAttempt(opts.studentId, opts.examTitle, finalScore, 'exam', opts.attemptId)
  }

  // خبر به شاگرد — اپدیت فوق‌سنگین: اگر «🧪 آزمون‌ها» را خاموش کرده، نفرست
  if (opts.studentChatId && examPrefOn) {
    await sendTelegramHtml(
      opts.studentChatId,
      `📊 تصحیح آزمون «<b>${escapeTelegramHtml(opts.examTitle)}</b>» آماده شد!\nنمرهٔ نهایی (شامل تشریحی): <b>${finalScore}/100</b> 🎉\n\n<blockquote>${escapeTelegramHtml(feedbackText.slice(0, 800))}</blockquote>`,
      {}
    ).catch(() => {})
  }
  // خبر به استاد
  await notifyTeacher(
    `🤖 <b>تصحیح هوشمند انجام شد</b>\n${escapeTelegramHtml(opts.studentName)} — «${escapeTelegramHtml(opts.examTitle)}»\nنمرهٔ نهایی: <b>${finalScore}/100</b>${suggested ? `\nسطح پیشنهادی: <b>${suggested}</b>` : ''}\nبازخورد کامل در پنل ← آزمون‌ها`
  ).catch(() => {})
}
