import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { currentTeacher } from '@/lib/teachers'
import { teacherContext, canWrite, assertOwnedStudent, audit, errorResponse, HttpError } from '@/lib/rbac'
import {
  getAutonomy, setAutonomy, getDailyLimit, setDailyLimit,
  getFeedbackStrictness, setFeedbackStrictness,
  isDailyQuizEnabled, setDailyQuizEnabled, isDiarioNudgeEnabled, setDiarioNudgeEnabled,
  isFeedbackApprovalEnabled, setFeedbackApprovalEnabled,
  usageToday, stats7d, runAIJob, aiVision, aiTTS, extractJson, teacherChat,
  buildStudentContext, clearMemory, AIRateLimitError,
  genLessonPlan, genExercises, genExamQuestions, genFlashcards, correctWriting, analyzeGrammar,
  speakingFeedback, summarizeSession, genParentReport, nextLessonSuggestion, trendAnalysis,
  dropoutRisk, translateText, genContent, analyzeStudent,
  genCurriculum, genRoleplay, genCultureNote, genHomeworkFromSession, genTeacherDigest,
  genMotivation, genWaitlistReply, digestMaterial, genDelePractice, genPronunciationDrill,
  genBoardGame, genSongActivity, improveText, batchRiskScan, genPersonalPractice,
} from '@/lib/ai'
import { getProvidersHealth, saveFallbackKeys, maskFallbackKeys, probeProviders, redactMessage, type FallbackKeys, type KeyField } from '@/lib/ai-providers'
import { getDiarioLimits, setDiarioLimits, type DiarioLimits } from '@/lib/diario'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

// مرحلهٔ ۱۴ ممیزی — سبک یادگیریِ معتبر (مطابق اسکیمای تحلیل AI)
const LEARNING_STYLES = new Set(['visual', 'auditory', 'reading', 'kinesthetic'])

/**
 * لایهٔ هوشمند — نسخهٔ ۶:
 *  GET  → وضعیت + آمار ۷ روزه + کارهای اخیر + صف بازبینی
 *  POST → generate (۲۵ مولد) | chat (شاگرد) | teacher_chat (کوپایلوت) |
 *         vision (عکس) | tts (تلفظ) | feedback (👍👎) | clear_chat | apply | skip | settings
 */

async function ownedStudentContext(teacherId: string, studentId: string) {
  const sc = await buildStudentContext(studentId, teacherId)
  if (!sc) throw new HttpError(404, 'شاگرد پیدا نشد')
  return sc
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const url = new URL(request.url)

    // ——— حافظهٔ گفتگوی شاگرد (با توکن شخصی، بدون ورود) ———
    const studentToken = url.searchParams.get('s')
    if (studentToken) {
      const student = await db.student.findUnique({ where: { token: studentToken }, select: { id: true } })
      if (!student) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 404 })
      const { loadMemory } = await import('@/lib/ai')
      const msgs = await loadMemory({ studentId: student.id, take: 16 })
      // دور ۶۵ (فاز ۳) — توکن در URL است؛ بدون no-store پاسخِ حافظهٔ گفتگو
      // در کش میانی/مرورگر با همان توکن در URL ذخیره می‌شود — همان کلاسِ حفرهٔ
      // دور ۴۲/۴۳ که برای سه مسیر دیگرِ توکن‌محور بسته شد.
      return NextResponse.json({ messages: msgs }, { headers: { 'cache-control': 'no-store' } })
    }

    const teacher = await teacherContext(request)
    // مرحلهٔ ۱۰ ممیزی (P1) — فید AI فقط کارهای خودِ استاد (owner همه)؛
    // قبلاً findMany بدون where بود → استاد کارهای AI استادِ دیگر را می‌دید.
    const me = teacher.role === 'owner' ? {} : { teacherId: teacher.id }
    const [autonomy, limit, dailyQuiz, diarioNudge, strictness, feedbackApproval, usage, stats, jobs, studentRows, providers, diarioLimits, pendingApproval] = await Promise.all([
      getAutonomy(), getDailyLimit(), isDailyQuizEnabled(), isDiarioNudgeEnabled(), getFeedbackStrictness(), isFeedbackApprovalEnabled(), usageToday(), stats7d(),
      db.aIJob.findMany({ where: me, orderBy: { at: 'desc' }, take: 60 }),
      db.student.findMany({ where: me, select: { id: true, name: true } }),
      getProvidersHealth(),
      getDiarioLimits(),
      db.dailyText.count({ where: { status: 'pending_approval' } }),
    ])
    const nameById = new Map(studentRows.map((s) => [s.id, s.name]))

    return NextResponse.json({
      autonomy,
      dailyLimit: limit,
      feedbackStrictness: strictness,
      feedbackApprovalEnabled: feedbackApproval,
      studentChatEnabled: false, // برداشته شد (نسخهٔ ۲۶) — AI شاگرد فقط diario
      diarioLimits,
      dailyQuizEnabled: dailyQuiz,
      diarioNudgeEnabled: diarioNudge,
      usage,
      stats,
      jobs: jobs.map((j) => ({
        id: j.id,
        kind: j.kind,
        studentName: j.studentId ? nameById.get(j.studentId) ?? null : null,
        prompt: j.prompt.slice(0, 200),
        output: j.output ? j.output.slice(0, 400) : null,
        status: j.status,
        action: j.action,
        applied: j.applied,
        error: j.error,
        feedback: j.feedback,
        durationMs: j.durationMs,
        at: j.at.toISOString(),
      })),
      queueCount: jobs.filter((j) => j.status === 'done' && j.action && !j.applied).length,
      providers,
      // متن‌های روزانهٔ در انتظار تایید استاد — نمایان‌سازی در دور ۲
      pendingApproval,
    })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    // بدنهٔ JSON خراب = ۴۰۰ (نه ۵۰۰)
    let body: Record<string, any>
    try {
      body = await safeJson<Record<string, any>>(request)
    } catch {
      return NextResponse.json({ error: 'درخواست نامعتبر است' }, { status: 400 })
    }
    const action = String(body.action || '')

    // ——— گفتگوی آزادِ شاگرد با هوش مصنوعی — برداشته شد (نسخهٔ ۲۶) ———
    // هوش مصنوعیِ شاگردها فقط در «متن روزانه» فعال است (فیدبک diario).
    if (action === 'chat') {
      throw new HttpError(403, 'گفتگوی آزاد با هوش مصنوعی برداشته شد — فیدبک فقط برای «متن روزانه» فعال است (📝 diario)')
    }

    // ——— تلفظ (TTS) — فقط استاد (سیاست نسخهٔ ۲۶) ———
    // هوش مصنوعیِ شاگردها فقط در «متن روزانه» فعال است؛ توکن شاگرد و کاربر
    // بی‌نام دیگر به TTS (مصرف AI) دسترسی ندارند.
    if (action === 'tts') {
      if (body.s) throw new HttpError(403, 'هوش مصنوعیِ شاگرد فقط برای «متن روزانه» فعال است (📝 diario)')
      const text = String(body.text || '').slice(0, 500)
      if (!text) throw new HttpError(400, 'متنی فرستاده نشده')
      const teacher = await teacherContext(request)
      const audio = await aiTTS(text, { teacherId: teacher.id })
      return NextResponse.json({ ok: true, audio })
    }

    // ——— همهٔ کارهای بعدی نیاز به ورود استاد دارند ———
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    if (action === 'settings') {
      if (body.autonomy === 'auto' || body.autonomy === 'suggest') await setAutonomy(body.autonomy)
      if (body.dailyLimit) await setDailyLimit(Number(body.dailyLimit))
      if (typeof body.feedbackApproval === 'boolean') await setFeedbackApprovalEnabled(body.feedbackApproval)
      if (typeof body.dailyQuizEnabled === 'boolean') await setDailyQuizEnabled(body.dailyQuizEnabled)
      if (typeof body.diarioNudgeEnabled === 'boolean') await setDiarioNudgeEnabled(body.diarioNudgeEnabled)
      if (body.feedbackStrictness === 'lenient' || body.feedbackStrictness === 'balanced' || body.feedbackStrictness === 'strict') await setFeedbackStrictness(body.feedbackStrictness)
      // ——— محدودیت‌های متن روزانه (نسخهٔ ۲۶) ———
      if (body.diarioLimits && typeof body.diarioLimits === 'object') {
        const d = body.diarioLimits as Partial<DiarioLimits>
        await setDiarioLimits({
          ...(d.minLen !== undefined ? { minLen: Number(d.minLen) } : {}),
          ...(d.maxLen !== undefined ? { maxLen: Number(d.maxLen) } : {}),
          ...(d.dailyCount !== undefined ? { dailyCount: Number(d.dailyCount) } : {}),
          ...(d.scopeNote !== undefined ? { scopeNote: String(d.scopeNote) } : {}),
        })
      }
      await audit({ actor: teacher, action: 'ai_settings', entity: 'Setting', detail: JSON.stringify({ a: body.autonomy, l: body.dailyLimit }) })
      return NextResponse.json({ ok: true })
    }

    // ——— زنجیرهٔ پشتیبان AI (نسخهٔ ۱۳): ذخیرهٔ کلیدهای سرویس‌های رایگان ———
    if (action === 'fallback_keys') {
      const updates: Partial<Record<KeyField, string>> = {}
      if (body.keys && typeof body.keys === 'object') {
        const raw = body.keys as Record<string, unknown>
        for (const [k, v] of Object.entries(raw)) {
          if (typeof v === 'string' && v.trim()) (updates as Record<string, string>)[k] = v.trim()
        }
      }
      const clear = Array.isArray(body.clear)
        ? (body.clear as unknown[]).filter((x): x is KeyField => typeof x === 'string')
        : []
      const saved = await saveFallbackKeys(updates, clear)
      await audit({ actor: teacher, action: 'ai_fallback_keys', entity: 'Setting', detail: JSON.stringify({ saved: Object.keys(maskFallbackKeys(saved)), cleared: clear }) })
      return NextResponse.json({ ok: true, keys: maskFallbackKeys(saved as FallbackKeys), providers: await getProvidersHealth() })
    }

    // ——— تست زندهٔ همهٔ سرویس‌های آمادهٔ زنجیره ———
    if (action === 'test_providers') {
      const providers = await probeProviders()
      await audit({ actor: teacher, action: 'ai_test_providers', entity: 'Setting', detail: 'زنجیرهٔ پشتیبان تست شد' })
      return NextResponse.json({ ok: true, providers })
    }

    // ——— گفتگوی استاد با دستیارِ همکار ———
    if (action === 'teacher_chat') {
      const history = Array.isArray(body.history)
        ? (body.history as { role: 'user' | 'assistant'; content: string }[])
            .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .slice(-8)
        : []
      if (history.length === 0) throw new HttpError(400, 'پیامی فرستاده نشده است')
      const job = await db.aIJob.create({
        data: { kind: 'copilot', teacherId: teacher.id, prompt: (history.at(-1)?.content || '').slice(0, 1000), status: 'pending' },
      })
      const started = Date.now()
      try {
        const reply = await teacherChat({ id: teacher.id, name: teacher.name }, history)
        await db.aIJob.update({
          where: { id: job.id },
          data: { output: reply.slice(0, 4000), status: 'done', durationMs: Date.now() - started },
        })
        return NextResponse.json({ ok: true, reply })
      } catch (e) {
        const msg = redactMessage(e instanceof Error ? e.message : String(e))
        await db.aIJob.update({ where: { id: job.id }, data: { status: 'error', error: msg.slice(0, 300) } })
        throw e
      }
    }

    // ——— پاک‌کردن حافظهٔ گفتگو ———
    if (action === 'clear_chat') {
      // مرحلهٔ ۱۰ ممیزی (P1) — پاک‌کردن حافظهٔ شاگردِ استادِ دیگر → 404
      if (body.studentId) await assertOwnedStudent(teacher, String(body.studentId))
      const n = body.studentId
        ? await clearMemory({ studentId: String(body.studentId) })
        : await clearMemory({ teacherId: teacher.id })
      await audit({ actor: teacher, action: 'ai_clear_memory', entity: 'AIConversation', detail: `${n} پیام` })
      return NextResponse.json({ ok: true, removed: n })
    }

    // ——— دیدن عکس (Vision): خواندن برگه/کتاب و تصحیح ———
    if (action === 'vision') {
      const image = String(body.image || '')
      if (!image || image.length < 100) throw new HttpError(400, 'عکس فرستاده نشده')
      const want = body.want === 'correct' ? 'correct' : 'read'
      const studentId = body.studentId ? String(body.studentId) : null
      let level = String(body.level || 'A2')
      if (studentId) {
        const sc = await ownedStudentContext(teacher.id, studentId)
        level = sc.student.level || level
      }
      const prompt = want === 'correct'
        ? `این عکس تمرین نوشتار اسپانیایی یک شاگرد سطح ${level} است. همهٔ متن را دقیق بخوان، غلط‌ها را فهرست کن (غلط → درست → توضیح فارسی)، نمره از ۲۰ بده و نسخهٔ اصلاح‌شده را بنویس. فارسی توضیح بده.`
        : `این عکس را دقیق توصیف کن و تمام متن اسپانیایی داخلش را استخراج کن. اگر تمرین/سؤال است، پاسخ‌نامه هم بده. فارسی توضیح بده.`
      const result = await aiVision(image, prompt, { teacherId: teacher.id, studentId, kind: want === 'correct' ? 'vision_correct' : 'vision_read' })
      return NextResponse.json({ ok: true, id: result.id, output: result.output })
    }

    // ——— بازخورد 👍/👎 روی کیفیت خروجی ———
    if (action === 'feedback') {
      const id = String(body.id || '')
      const v = Number(body.value) === 1 ? 1 : -1
      const job = await db.aIJob.findUnique({ where: { id } })
      if (!job) throw new HttpError(404, 'کار پیدا نشد')
      await db.aIJob.update({ where: { id }, data: { feedback: job.feedback === v ? null : v } })
      return NextResponse.json({ ok: true, feedback: job.feedback === v ? null : v })
    }

    if (action === 'generate') {
      const kind = String(body.kind || '')
      const studentId = body.studentId ? String(body.studentId) : null
      let sc: Awaited<ReturnType<typeof ownedStudentContext>> | null = null
      if (studentId) sc = await ownedStudentContext(teacher.id, studentId)
      const ctx = sc?.context || ''

      let result: { id: string; output: string }
      switch (kind) {
        // ——— مولدهای اصلی ———
        case 'lesson_plan':
          result = (await genLessonPlan(String(body.topics || 'مکالمهٔ روزمره'), String(body.level || 'A2'), Number(body.durationMin) || 60, teacher.id))
          break
        case 'exercise':
          result = (await genExercises(String(body.topic || ctx.slice(0, 300) || 'مکالمهٔ روزمره'), String(body.level || sc?.student.level || 'A2'), Number(body.count) || 5, teacher.id, studentId))
          break
        case 'exam_gen':
          result = (await genExamQuestions(String(body.topics || 'گرامر و واژگان سطح ' + (body.level || 'A2')), String(body.level || 'A2'), Number(body.count) || 5, teacher.id))
          break
        case 'flashcards':
          result = (await genFlashcards(String(body.topic || 'مکالمهٔ روزمره'), String(body.level || 'A2'), Number(body.count) || 8, teacher.id, studentId))
          break
        case 'writing':
          if (!body.text) throw new HttpError(400, 'متن نوشتار شاگرد را بفرست')
          result = (await correctWriting(String(body.text), String(body.level || sc?.student.level || 'A2'), teacher.id, studentId))
          break
        case 'grammar':
          if (!body.mistakes) throw new HttpError(400, 'فهرست اشتباهات را بفرست')
          result = (await analyzeGrammar(String(body.mistakes), teacher.id, studentId))
          break
        case 'speaking': {
          // پنل «text» می‌فرستد — سازگار با «transcript» (نسخهٔ ۲۶)
          const transcript = body.transcript ?? body.text
          if (!transcript) throw new HttpError(400, 'متن گفتار را بفرست')
          result = (await speakingFeedback(String(transcript), String(body.level || 'A2'), teacher.id, studentId))
          break
        }
        case 'summary':
          result = (await summarizeSession(String(body.topics || ''), body.notes ? String(body.notes) : null, teacher.id, studentId))
          break
        case 'parent_report':
          if (!ctx) throw new HttpError(400, 'شاگرد را انتخاب کن')
          result = (await genParentReport(ctx, teacher.id, studentId))
          break
        case 'next_lesson':
          if (!ctx) throw new HttpError(400, 'شاگرد را انتخاب کن')
          result = (await nextLessonSuggestion(ctx, teacher.id, studentId))
          break
        case 'trend':
          if (!ctx) throw new HttpError(400, 'شاگرد را انتخاب کن')
          result = (await trendAnalysis(ctx, teacher.id, studentId))
          break
        case 'dropout':
          if (!ctx) throw new HttpError(400, 'شاگرد را انتخاب کن')
          result = (await dropoutRisk(ctx, teacher.id, studentId))
          break
        case 'translate':
          if (!body.text) throw new HttpError(400, 'متن را بفرست')
          result = (await translateText(String(body.text), body.direction === 'fa2es' ? 'fa2es' : 'es2fa', teacher.id))
          break
        case 'content':
          result = (await genContent(String(body.topic || 'مکالمهٔ روزمره'), String(body.type || 'متن کوتاه'), String(body.level || 'A2'), teacher.id))
          break
        case 'analysis':
          if (!ctx) throw new HttpError(400, 'شاگرد را انتخاب کن')
          result = (await analyzeStudent(ctx, teacher.id, studentId))
          break
        // ——— مولدهای جدید نسخهٔ ۶ ———
        case 'curriculum':
          result = (await genCurriculum(String(body.topic || 'مکالمهٔ روزمره'), String(body.level || 'A2'), Math.min(12, Math.max(4, Number(body.count) || 8)), teacher.id))
          break
        case 'roleplay':
          result = (await genRoleplay(String(body.topic || 'رستوران'), String(body.level || sc?.student.level || 'A2'), teacher.id, studentId))
          break
        case 'culture':
          result = (await genCultureNote(String(body.topic || 'سن‌های اسپانیا'), String(body.level || 'A2'), teacher.id))
          break
        case 'homework': {
          if (!ctx || !sc) throw new HttpError(400, 'شاگرد را انتخاب کن')
          const topics = String(body.topics || sc.context.split('\n')[2]?.slice(0, 100) || 'جلسهٔ اخیر')
          const r = await genHomeworkFromSession(topics, sc.student.level || 'A2', teacher.id, studentId)
          result = { id: r.id, output: r.output }
          break
        }
        case 'personal_practice': {
          if (!studentId) throw new HttpError(400, 'شاگرد را انتخاب کن')
          const rp = await genPersonalPractice(studentId, teacher.id)
          result = { id: rp.id, output: rp.output }
          break
        }
        case 'teacher_digest': {
          // مرحلهٔ ۱۰ ممیزی (P1) — خلاصهٔ استاد فقط شاگردهای خودش (owner همه)
          const students = await db.student.findMany({
            where: teacher.role === 'owner' ? { archived: false } : { archived: false, teacherId: teacher.id },
            select: { id: true, name: true, level: true, sessions: { orderBy: { date: 'desc' }, take: 1, select: { date: true, topics: true } }, tasks: { where: { status: 'pending' }, select: { id: true } } },
            take: 25,
          })
          const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000)
          const summary = students.map((s) => {
            const last = s.sessions[0]
            const fresh = last && last.date >= weekAgo
            return `${s.name} (${s.level || '—'}): ${fresh ? `هفتهٔ خوب — «${last!.topics}»` : last ? `${Math.floor((Date.now() - last.date.getTime()) / 86400_000)} روز بی‌کلاس` : 'بدون جلسه'}${s.tasks.length ? `، ${s.tasks.length} تکلیف باز` : ''}`
          }).join('\n')
          result = (await genTeacherDigest(summary, teacher.id))
          break
        }
        case 'motivation': {
          if (!ctx) throw new HttpError(400, 'شاگرد را انتخاب کن')
          result = (await genMotivation(ctx, String(body.occasion || 'ادامهٔ مسیر'), teacher.id, studentId))
          break
        }
        case 'waitlist_reply': {
          const id = String(body.entryId || '')
          const entry = await db.waitlistEntry.findUnique({ where: { id } })
          if (!entry) throw new HttpError(404, 'درخواست پیدا نشد')
          result = (await genWaitlistReply(entry.name, entry.status, entry.note, teacher.id))
          break
        }
        case 'material':
          if (!body.text) throw new HttpError(400, 'متن را بفرست')
          result = (await (async () => {
            const r = await digestMaterial(String(body.text).slice(0, 6000), String(body.level || 'A2'), teacher.id)
            return { id: r.id, output: r.output }
          })())
          break
        case 'dele':
          result = (await genDelePractice(String(body.level || 'A2'), String(body.type || 'lectura'), teacher.id))
          break
        case 'pronunciation':
          if (!body.mistakes) throw new HttpError(400, 'الگوهای خطای تلفظ را بفرست')
          result = (await genPronunciationDrill(String(body.mistakes), String(body.level || 'A2'), teacher.id, studentId))
          break
        case 'game':
          result = (await genBoardGame(String(body.topic || 'ظرفیت رستوران'), String(body.level || 'A2'), Number(body.count) || 4, teacher.id))
          break
        case 'song':
          result = (await genSongActivity(String(body.topic || 'Despacito'), String(body.level || 'A2'), teacher.id))
          break
        case 'improve':
          if (!body.text) throw new HttpError(400, 'متن را بفرست')
          result = (await improveText(String(body.text), String(body.type || 'حرفه‌ای و صمیمی'), teacher.id))
          break
        case 'batch_risk': {
          // مرحلهٔ ۱۰ ممیزی (P1) — ریسک‌اسکن فقط شاگردهای خودش (owner همه)
          const students = await db.student.findMany({
            where: teacher.role === 'owner' ? { archived: false } : { archived: false, teacherId: teacher.id },
            select: { id: true, name: true, level: true, sessions: { orderBy: { date: 'desc' }, take: 1, select: { date: true } }, tasks: { where: { status: 'pending' }, select: { id: true } } },
            take: 30,
          })
          const gradeRows = await db.gradeEntry.findMany({
            where: { studentId: { in: students.map((s) => s.id) }, at: { gte: new Date(Date.now() - 60 * 24 * 3600_000) } },
            orderBy: { at: 'desc' },
            select: { studentId: true, score: true, maxScore: true },
          })
          const lastGrade = new Map<string, { score: number; maxScore: number }>()
          for (const g of gradeRows) if (!lastGrade.has(g.studentId)) lastGrade.set(g.studentId, g)
          const contexts = students.map((s) => {
            const last = s.sessions[0]
            const days = last ? Math.floor((Date.now() - last.date.getTime()) / 86400_000) : 999
            const g = lastGrade.get(s.id)
            return `${s.name} (${s.level || '—'}): ${days} روز از آخرین کلاس، ${s.tasks.length} تکلیف باز${g ? `، آخرین نمره ${g.score}/${g.maxScore}` : ''}`
          }).join('\n')
          if (!contexts) throw new HttpError(400, 'شاگردی ثبت نشده')
          result = (await batchRiskScan(contexts, teacher.id))
          break
        }
        default:
          throw new HttpError(400, 'نوع تولید نامعتبر است')
      }

      // تحلیل پروفایل: JSON را روی پروفایل شاگرد ذخیره کن
      if (kind === 'analysis' && studentId) {
        const parsed = extractJson<Record<string, unknown>>(result.output)
        if (parsed) {
          await db.student.update({
            where: { id: studentId },
            data: {
              analysis: JSON.stringify(parsed),
              // مرحلهٔ ۱۴ ممیزی — فقط سبک‌های شناخته‌شده ذخیره می‌شوند
              learningStyle: typeof parsed.learningStyle === 'string' && LEARNING_STYLES.has(parsed.learningStyle) ? parsed.learningStyle : undefined,
            },
          })
        }
      }

      // سیاست خودمختاری: کارهای کم‌خطر با خروجی ساخت‌یافته در حالت auto خودشان اعمال می‌شوند
      const autonomy = await getAutonomy()
      let appliedNote: string | null = null
      if (autonomy === 'auto' && result) {
        try {
          const auto = await applyJobOutput(result.id, teacher.id)
          if (auto) appliedNote = auto
        } catch { /* اعمال خودکار اختیاری است — خطا نباید پاسخ را خراب کند */ }
      }

      return NextResponse.json({
        ok: true,
        id: result.id,
        output: result.output,
        appliedNote,
        autonomy,
      })
    }

    // ——— اعمال/رد خروجی از صف بازبینی ———
    if (action === 'apply' || action === 'skip') {
      const id = String(body.id || '')
      const job = await db.aIJob.findUnique({ where: { id } })
      if (!job) throw new HttpError(404, 'کار پیدا نشد')
      // مرحلهٔ ۱۰ ممیزی (P1) — اعمال/ردِ کارِ استادِ دیگر → 404
      if (job.teacherId && job.teacherId !== teacher.id && teacher.role !== 'owner')
        throw new HttpError(404, 'کار پیدا نشد')

      if (action === 'skip') {
        await db.aIJob.update({ where: { id }, data: { applied: 'skipped' } })
        return NextResponse.json({ ok: true })
      }

      // مرحلهٔ ۱۴ ممیزی — نشانگرِ دقیقِ applyJobOutput (applied:vocab:3،
      // skipped:invalid-level و…) بازنویسی نمی‌شود؛ فقط وقتی چیزی ثبت نشده
      // باشد برچسب عمومیِ «applied» می‌خورد.
      const appliedNote = (await applyJobOutput(id, teacher.id)) || 'تایید شد'
      const cur = await db.aIJob.findUnique({ where: { id }, select: { applied: true } })
      if (cur && cur.applied !== 'applied' && !cur.applied?.startsWith('applied:') && !cur.applied?.startsWith('skipped:')) {
        await db.aIJob.update({ where: { id }, data: { applied: 'applied' } })
      }
      await audit({ actor: teacher, action: 'ai_apply', entity: 'AIJob', entityId: id, detail: appliedNote })
      return NextResponse.json({ ok: true, appliedNote })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    // محدودکنندهٔ نرخ هر کاربر → پاسخ درست ۴۲۹ (نه ۵۰۰)
    if (e instanceof AIRateLimitError) {
      return NextResponse.json({ error: e.message }, { status: 429 })
    }
    return errorResponse(e)
  }
}

/** اعمال خروجی ساخت‌یافتهٔ AIJob — مشترک بین حالت خودکار و تأیید دستی */
async function applyJobOutput(jobId: string, teacherId: string): Promise<string | null> {
  const job = await db.aIJob.findUnique({ where: { id: jobId } })
  if (!job || job.status !== 'done' || !job.output) return null
  const studentId = job.studentId

  if (job.action === 'flashcards') {
    if (!studentId) return null
    const cards = extractJson<{ front: string; back: string; example?: string }[]>(job.output)
    if (!cards?.length) return null
    let n = 0
    for (const c of cards.slice(0, 20)) {
      if (c.front && c.back) {
        await db.vocabCard.create({
          data: { studentId, front: c.front.slice(0, 300), back: c.back.slice(0, 500), example: c.example?.slice(0, 500) ?? null, source: 'ai' },
        })
        n++
      }
    }
    await db.aIJob.update({ where: { id: job.id }, data: { applied: `applied:vocab:${n}` } })
    return `${n} فلش‌کارت ساخته شد`
  }

  if (job.action === 'questions') {
    const qs = extractJson<{ type: string; text: string; options?: string[]; answer?: string; explanation?: string; category?: string; level?: string }[]>(job.output)
    if (!qs?.length) return null
    let n = 0
    for (const q of qs.slice(0, 30)) {
      if (!q.text) continue
      await db.question.create({
        data: {
          teacherId,
          category: ['vocab', 'grammar', 'listening', 'reading', 'placement', 'culture', 'mixed'].includes(q.category || '') ? q.category! : 'mixed',
          level: q.level || null,
          type: ['mc', 'tf', 'blank', 'open'].includes(q.type) ? q.type : 'mc',
          text: q.text.slice(0, 1000),
          options: q.options && q.options.length > 1 ? JSON.stringify(q.options.slice(0, 6)) : null,
          answer: q.answer != null ? String(q.answer) : null,
          explanation: q.explanation?.slice(0, 1000) ?? null,
        },
      })
      n++
    }
    await db.aIJob.update({ where: { id: job.id }, data: { applied: `applied:question:${n}` } })
    return `${n} سؤال به بانک اضافه شد`
  }

  if (job.action === 'homework' && studentId) {
    const hw = extractJson<{ title: string; items: string[] }>(job.output)
    if (!hw?.items?.length) return null
    const task = await db.task.create({
      data: { studentId, title: hw.title.slice(0, 120) || 'تکلیف هوشمند', sentVia: 'auto' },
    })
    for (let i = 0; i < Math.min(hw.items.length, 8); i++) {
      await db.taskItem.create({ data: { taskId: task.id, text: String(hw.items[i]).slice(0, 500), order: i } })
    }
    await db.aIJob.update({ where: { id: job.id }, data: { applied: `applied:task:${hw.items.length}` } })
    return `تکلیف «${hw.title}» با ${hw.items.length} آیتم ساخته شد`
  }

  if (job.action === 'grade' && studentId) {
    const g = extractJson<{ score: number; feedback?: string }>(job.output)
    if (g == null || typeof g.score !== 'number') return null
    await db.gradeEntry.create({
      data: {
        studentId,
        title: (job.prompt.split('سؤال:')[0] || 'پاسخ تشریحی').slice(0, 60).trim() || 'پاسخ تشریحی',
        // مرحلهٔ ۱۴ ممیزی — clamp: نمرهٔ خارج از ۰–۱۰۰ (منفی/بزرگ) هرگز در کارنامه نمی‌نشیند
        score: Math.max(0, Math.min(100, Math.round(g.score))) / 5, // ۰-۱۰۰ → ۰-۲۰
        maxScore: 20,
        kind: 'exam',
        note: g.feedback?.slice(0, 500) ?? null,
      },
    })
    await db.aIJob.update({ where: { id: job.id }, data: { applied: 'applied:grade' } })
    return 'نمرهٔ تشریحی ثبت شد'
  }

  if (job.action === 'placement' && studentId) {
    const p = extractJson<{ level: string }>(job.output)
    if (!p?.level) return null
    // مرحلهٔ ۱۴ ممیزی — فقط سطحِ معتبرِ CEFR نوشته می‌شود (خروجی AI هرگز خام در پروفایل نمی‌نشیند)
    const lv = String(p.level).trim().toUpperCase()
    if (!/^(A1|A2|B1|B2|C1|C2)(\.[12])?$/.test(lv)) {
      await db.aIJob.update({ where: { id: job.id }, data: { applied: 'skipped:invalid-level' } })
      return `سطح پیشنهادی («${String(p.level).slice(0, 20)}») معتبر نیست — ذخیره نشد`
    }
    await db.student.update({ where: { id: studentId }, data: { level: lv } })
    await db.aIJob.update({ where: { id: job.id }, data: { applied: `applied:level:${lv}` } })
    return `سطح شاگرد ${lv} شد`
  }

  return null
}
