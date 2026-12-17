/**
 * ai/feedback — فیدبک متن روزانهٔ شاگرد + تمرین شخصی‌سازی‌شده.
 * دور ۳۴ (مرحلهٔ ۲۹ ممیزی): از ai.ts تک‌پارچه جدا شد.
 */

import { db } from '@/lib/db'
import { getSetting } from '@/lib/settings'
import { runAIJob, extractJson, aiJson, BASE_ES } from './providers'
import { sanitizeStudentInput, buildStudentContext, buildStudentNeeds } from './memory'
import { formatJalali } from '@/lib/jalali'
import {
  buildDailyGroundingFull, buildStudentScope, computeHandoutReach,
  studentTextHasOutOfScope, stripOutOfScopeSentences, vocabCheckFails,
  buildStudentVocabCorpus, scanOutOfScopeSpanish, verifyCitation, quoteInStudentText,
  calibrateScore, NOT_TAUGHT_STD, latinWords, stripHtml, scopeDigestOf,
  auditDailyFeedback, DailyFeedbackJson, assembleDailyFeedback, STRICTNESS_CALIBRATION,
} from './scope'
import { getFeedbackStrictness, type FeedbackStrictness } from './generators'
import type { DailyGrounding, ScopeFinding, StudentScope } from './scope'
import type { StudentNeeds } from './memory'

export interface DailyFeedbackResult {
  id: string
  score: number
  feedback: string
  /** بینش AI برای استاد — جدا از فیدبک شاگرد (نسخهٔ ۹) */
  teacherNote: string | null
  /** JSON ساخت‌یافته برای مولد تمرین شخصی (نسخهٔ ۹) */
  meta: string
}

/**
 * فیدبک هوشمند متن روزانه — نسخهٔ ۹ (سه لایهٔ دفاعی):
 *  ۱) زمینهٔ محدودشده + فهرست سیاه صریح — استناد اجباری به جلسه/جزوهٔ واقعیِ همین شاگرد
 *  ۲) خروجی ساخت‌یافتهٔ JSON که در کد مونتاژ می‌شود + یادداشت جداگانه برای استاد
 *  ۳) اسکنر قطعی + ممیزی مستقل — ارجاع به مبحث تدریس‌نشده حذف می‌شود
 */
export async function dailyTextFeedback(
  student: { id: string; name: string; level: string | null; teacherId?: string | null },
  text: string,
  grounding: string | DailyGrounding | null,
  opts: { teacherId?: string | null } = {}
): Promise<DailyFeedbackResult> {
  const level = student.level || 'A2'
  const full = grounding && typeof grounding === 'object' ? grounding : null
  const groundingText = full ? full.text : String(grounding || '')
  const strictness = await getFeedbackStrictness().catch(() => 'balanced' as FeedbackStrictness)

  // ——— محدودهٔ ویژهٔ استاد (نسخهٔ ۲۶): «وسعتِ» فیدبک را استاد تعیین می‌کند ———
  // مثال: «این ماه تمرکز روی زمان حال ساده؛ موضوع‌ها: تعطیلات و سفر».
  // قوانین طلایی محدوده (فهرست آموخته‌ها) همیشه مقدم‌اند؛ این یاددوشت فقط
  // تمرکز/موضوع/لحنِ فیدبک را جهت می‌دهد، نه مرز دانش را باز می‌کند.
  let scopeLine = ''
  try {
    const { getDiarioLimits } = await import('@/lib/diario')
    const lim = await getDiarioLimits()
    const note = lim.scopeNote.trim()
    if (note) {
      scopeLine = `\n🎯 محدودهٔ ویژهٔ استاد برای این دوره (جهت‌دهنده؛ در تضاد با قوانین طلایی، قوانین طلایی مقدم‌اند — مرز دانش را باز نکن):\n«${note}»\n`
    }
  } catch { /* تنظیمی نیست */ }

  const r = await aiJson<DailyFeedbackJson>({
    kind: 'daily_text',
    teacherId: opts.teacherId ?? student.teacherId ?? null,
    studentId: student.id,
    system: `${BASE_ES}

الان «استاد خصوصی» این شاگرد هستی که متن روزانه‌اش (diario) را تصحیح و ارزیابی می‌کنی.

⛔ قوانین طلایی محدوده (SCOPE) — بالاتر از هر قاعدهٔ دیگری؛ بدون استثنا و بدون تعارف:
۱) تنها منبع قضاوت: فهرست جلسات و جزوه‌هایی که در ادامه می‌بینی — این‌ها فقط و فقط مال همین شاگردند. هر ساختار گرامری، زمان/صرف فعل یا واژه‌ای که آنجا نیست یعنی هنوز به این شاگرد آموزش داده نشده.
۲) مبحث تدریس‌نشده را به هیچ شکلی آموزش نده، تصحیح نکن، توضیح نده، تحسین نکن و در تمرین پیشنهادی نیاور — حتی اگر شاگرد خودش در متنش از آن استفاده کرده باشد و حتی اگر استفاده‌اش غلط باشد. در جدول غلط‌ها هم نیاور و «نسخهٔ درستِ» آن ساختار را هم به‌عنوان پیشنهاد ننویس.
۳) اگر شاگرد چیزی خارج از فهرست نوشت (مثلاً زمانی که هنوز تدریس نشده): در notTaughtNote حداکثر یک جملهٔ کوتاه و بدون اصطلاح فنی بنویس که برخی ساختارهای متنش مال جلسات آینده است و فعلاً تمرکزش روی جزوات فعلی باشد. نام زمان/قاعده را نیاور و هیچ اصلاحی برای آن ساختار پیشنهاد نکن.
۴) هر اصلاح و هر نکتهٔ آموزشی باید به منبعش استناد کند: نام جزوه یا موضوع جلسه را صریح بنویس («طبق جزوهٔ X» / «همان‌طور که در جلسهٔ … یاد گرفتی»).
۵) ارزیابی غنای واژگان فقط نسبت به واژه‌های موجود در جزوه‌ها، جلسات و تکالیف خودش.
۶) دانش عمومی‌ات فقط برای تشخیصِ داخل/خارج بودن محدوده به کار می‌آید؛ هیچ محتوای آموزشیِ خارج از منابع وارد فیدبک نکن — حتی اگر مفید به نظر برسد.
۷) املاء و آکسان همیشه قابل تصحیح است (dia→día، espanol→español، que→qué در جملهٔ پرسشی) — این‌ها به تدریس‌نشده بودنِ گرامر ربطی ندارند.

فقط JSON خروجی بده. لحن: گرم، انگیزشی، حرفه‌ای. توضیح‌ها فارسی؛ مثال‌های اسپانیایی با املای درست و آکسان‌های لازم.`,
    schemaHint: '{"score":16,"greeting":"یک جملهٔ تشویقی شخصی که به محتوای همین متن و پیشرفت نسبت به متن‌های قبلی اشاره کند","corrections":[{"wrong":"بخش غلط متن شاگرد","right":"نسخهٔ درست","why":"توضیح کوتاه فارسی","type":"گرامر|املاء|واژگان","source":"جزوهٔ X / جلسهٔ Y"}],"strengths":["نقطهٔ قوت ۱","نقطهٔ قوت ۲"],"upgradeTips":["پیشنهاد ارتقا فقط از محدودهٔ تدریس‌شده"],"handoutLink":"از کدام جزوه/جلسه در متنش استفاده کرده و چطور؛ اگر می‌توانست بیشتر استفاده کند بگو","homeworkLink":"پیوند یک‌جمله‌ای با تکلیف باز مرتبط یا رشتهٔ خالی","nextPractice":["جملهٔ تمرینی اسپانیایی — ترجمهٔ فارسی"],"rewrite":"کل متن بازنویسی‌شده فقط با ساختارهای تدریس‌شده","notTaughtNote":"فقط اگر ساختار تدریس‌نشده‌ای در متنش هست: یک جملهٔ کوتاه بدون نام قاعده، وگرنه خالی","teacherNote":"بینش ۱-۲ جمله‌ای برای استاد: الگوی خطا، آمادگی برای مبحث بعد، وضعیت پیشرفت؛ یا خالی","closing":"جملهٔ پایانی انگیزشی"}',
    prompt: `متن روزانهٔ (diario) این شاگرد سطح ${level}:

"""${text}"""

${groundingText ? `زمینهٔ کامل این شاگرد — فهرست آموخته‌شده + متن کامل جزوه‌هایش + تکالیف + روند قبلی + فهرست سیاه:\n${groundingText}` : 'هیچ جلسه یا جزوه‌ای برای این شاگرد ثبت نشده — فوق‌محافظه‌کار باش: فقط تشویق + تصحیح املاء/آکسان + مباحث جلسهٔ اول هر دوره (سلام، معرفی خود، حاضرِ ser/estar/tener، اعداد).'}
${scopeLine}
حالا فیدبک را به‌صورت JSON با این اجزا بساز:
• score: نمرهٔ این متن از ۲۰ (عدد صحیح). ${STRICTNESS_CALIBRATION[strictness]} استفاده از مبحث تدریس‌نشده نه امتیاز می‌آورد نه جریمه — اصلاً وارد ارزیابی نشود.
• greeting: یک جملهٔ تشویقی شخصی که به محتوای همین متن اشاره کند (و اگر متن‌های قبلی دارد، به پیشرفت/روندش هم).
• corrections: فقط غلط‌های مربوط به ساختارها و واژه‌های تدریس‌شده (حداکثر ۶ مورد، از مهم‌ترین). هر مورد wrong (عیناً از متن شاگرد)، right (نسخهٔ درست — فقط با ساختارهای تدریس‌شده)، why (توضیح کوتاه فارسی)، type (گرامر/املاء/واژگان)، source (نام جزوه یا جلسه). اگر غلطی از آموخته‌های تدریس‌شده پیدا نشد، آرایه را خالی بگذار و در strengths دو نکتهٔ ارتقا از همان محدوده بده.
• strengths: ۱-۳ نقطهٔ قوت واقعی متن (استفادهٔ خوب از آموخته‌ها، روانی، خلاقیت).
• upgradeTips: ۱-۲ پیشنهاد کوتاه فقط از محدودهٔ تدریس‌شده.
• handoutLink: صریح بنویس از کدام جزوه/جلسه در متنش استفاده کرده و چطور؛ اگر می‌توانست از آموخته‌ها بیشتر استفاده کند و نکرده، پیشنهاد بده. اگر هیچ جزوه/جلسه‌ای نیست، خالی بگذار.
• homeworkLink: اگر تکلیف باز مرتبطی دارد، در یک جمله به آن پیوند بده؛ وگرنه خالی.
• nextPractice: ۲-۳ جملهٔ تمرینی برای فردا — فقط از محدودهٔ تدریس‌شده، هر کدام اسپانیایی + خط تیره + ترجمهٔ فارسی.
• rewrite: کل متن روزانهٔ او را فقط با ساختارها و واژه‌های تدریس‌شده بازنویسی کن — جمله‌های مال مباحث تدریس‌نشده را به ساختارهای حاضر برگردان یا حذف کن.
• notTaughtNote: فقط اگر شاگرد ساختار تدریس‌نشده‌ای به‌کار برده — یک جملهٔ کوتاه محترمانه بدون نام‌بردن از قاعده/زمان؛ وگرنه خالی.
• teacherNote: بینش کوتاه برای استاد (شاگرد نمی‌بیند): الگوی خطاهای امروز، آمادگی برای کدام مبحث بعدی، یا وضعیت روند. اگر نکتهٔ مهمی نیست خالی بگذار.
• closing: یک جملهٔ پایانی انگیزشی.

یادت باشد: فهرست سیاهِ زمینه را مثل قانون بپذیر — هیچ جزئیاتی از آن ساختارها در هیچ فیلدی نیاور.`,
    temperature: 0.4,
    thinking: true,
    maxTokens: 2400,
  })

  // ——— موتور راستی‌آزمایی داده‌محور (نسخهٔ ۱۱) — هر ادعای AI باید از دادهٔ واقعی بیاید ———
  const verify = { droppedQuote: [] as string[], droppedTense: 0, droppedVocab: 0, strippedSource: 0, droppedLink: false, scoreAdjusted: [] as string[] }
  const rawCorpus = new Set(full?.vocabCorpus ?? [])
  const vocabActive = rawCorpus.size >= 25 // کورپوس فقیر → چک واژگان معنا ندارد
  const checkCorpus = new Set(rawCorpus)
  for (const w of latinWords(text)) if (w.length >= 3) checkCorpus.add(w) // جملهٔ خود شاگرد همیشه مجاز است
  const citationTargets = full
    ? [...full.handoutTitles, ...full.sessionTopics, ...full.handoutTopics].filter(Boolean)
    : []

  if (Array.isArray(r.data.corrections)) {
    // نرمال‌سازی HTML (نسخهٔ ۱۲): مدل گاهی تگ HTML داخل فیلدها می‌گذارد — قبل از هر چک پاک شود
    for (const cc of r.data.corrections) {
      if (!cc) continue
      if (typeof cc.wrong === 'string') cc.wrong = stripHtml(cc.wrong).trim()
      if (typeof cc.right === 'string') cc.right = stripHtml(cc.right).trim()
      if (typeof cc.why === 'string') cc.why = stripHtml(cc.why).trim()
      if (typeof cc.source === 'string') cc.source = stripHtml(cc.source).trim()
      if (typeof cc.type === 'string') cc.type = stripHtml(cc.type).trim()
    }
    r.data.corrections = r.data.corrections.filter((cc) => {
      if (!cc || !cc.wrong || !cc.right) return true
      // ۰) تصحیحِ بی‌اثر (wrong === right) فقط نویز است — حذف (نسخهٔ ۱۲)
      if (String(cc.wrong).trim().replace(/\s+/g, ' ') === String(cc.right).trim().replace(/\s+/g, ' ')) {
        verify.droppedQuote.push(`بی‌اثر: ${String(cc.wrong).slice(0, 40)}`)
        return false
      }
      // ۱) «غلط» باید عیناً از متن خود شاگرد باشد — غلطِ ساخته‌شدهٔ AI حذف می‌شود
      if (!quoteInStudentText(String(cc.wrong), text)) {
        verify.droppedQuote.push(String(cc.wrong).slice(0, 60))
        return false
      }
      // ۲) ساختار تدریس‌نشده (اسکنر قطعی)
      const blob = `${cc.wrong} ${cc.right} ${cc.why || ''}`
      if (full && scanOutOfScopeSpanish(blob, text, full.tenseStatus).length) {
        verify.droppedTense++
        return false
      }
      // ۳) واژه‌های «درست» باید از واژگان واقعی شاگرد بیایند
      if (vocabActive && vocabCheckFails(`${cc.right} ${cc.why || ''}`, checkCorpus, 2)) {
        verify.droppedVocab++
        return false
      }
      return true
    })
    // ۴) استناد «طبق جزوهٔ X» باید به جزوه/جلسهٔ واقعی اشاره کند — استناد جعلی حذف می‌شود
    for (const cc of r.data.corrections) {
      if (!cc?.source || !citationTargets.length) continue
      const v = verifyCitation(String(cc.source), citationTargets)
      if (v == null) { cc.source = undefined; verify.strippedSource++ } else cc.source = v
    }
  }
  // ۵) تمرین‌های فردا فقط با واژه‌های واقعیِ شاگرد
  if (vocabActive && Array.isArray(r.data.nextPractice)) {
    const good = (r.data.nextPractice as string[]).filter((p) => !vocabCheckFails(String(p || ''), checkCorpus, 3))
    verify.droppedVocab += (r.data.nextPractice as string[]).length - good.length
    r.data.nextPractice = good
  }
  // ۵ب) تمرین‌های فردا نباید ساختار تدریس‌نشده تمرین بدهند (نسخهٔ ۱۲ — اسکنر قطعی)
  if (full && Array.isArray(r.data.nextPractice)) {
    const before = (r.data.nextPractice as string[]).length
    r.data.nextPractice = (r.data.nextPractice as string[]).filter((p) => scanOutOfScopeSpanish(String(p || ''), '', full.tenseStatus).length === 0)
    verify.droppedTense += before - (r.data.nextPractice as string[]).length
  }
  // ۶) بازنویسی اگر واژگانش خارج از دامنهٔ واقعی شاگرد بود حذف می‌شود
  if (vocabActive && r.data.rewrite && vocabCheckFails(String(r.data.rewrite), checkCorpus, 8)) {
    r.data.rewrite = undefined
    verify.droppedVocab++
  }
  // ۶ب) بازنویسی باید فقط با ساختارهای تدریس‌شده باشد — مورفولوژی ممنوع = حذف کل بازنویسی (نسخهٔ ۱۲)
  if (full && r.data.rewrite && scanOutOfScopeSpanish(String(r.data.rewrite), '', full.tenseStatus).length) {
    r.data.rewrite = undefined
    verify.droppedTense++
  }
  // ۷) پیوند با جزوه: نام جزوه‌های «...» باید واقعی باشد
  if (r.data.handoutLink?.trim() && citationTargets.length) {
    const names = [...String(r.data.handoutLink).matchAll(/«([^»]+)»/g)].map((m) => m[1])
    if (names.length && !names.some((n) => verifyCitation(n, citationTargets) != null)) {
      r.data.handoutLink = undefined
      verify.droppedLink = true
    }
  }
  // ۷ب) یادداشت تدریس‌نشدهٔ قطعی (نسخهٔ ۱۲): کد تشخیص داده متنِ شاگرد ساختارِ خارج از محدوده دارد و مدل یادداشت ننوشته → یادداشت استاندارد
  if (full && !r.data.notTaughtNote?.trim() && studentTextHasOutOfScope(text, full.tenseStatus)) {
    r.data.notTaughtNote = NOT_TAUGHT_STD
  }
  // ۸) نمرهٔ داده‌محور: با تعداد غلط و طول متن کالیبره می‌شود
  const wordCount = text.split(/\s+/).filter(Boolean).length
  const calib = calibrateScore(Number(r.data.score || 0), {
    corrections: (r.data.corrections || []).filter((c) => c && c.wrong && c.right).length,
    wordCount,
    strictness,
    prevScores: full?.prevScores ?? [],
  })
  r.data.score = calib.score
  verify.scoreAdjusted = calib.adjusted

  let { score, feedback } = assembleDailyFeedback(r.data, r.output)
  const teacherNote = (r.data.teacherNote || '').trim().slice(0, 600) || null

  // ——— لایهٔ ۳: اسکنر قطعی + ممیزی مشروط (نسخهٔ ۱۲) ———
  let findings: ScopeFinding[] = []
  if (full) {
    try {
      findings = scanOutOfScopeSpanish(feedback, text, full.tenseStatus)
    } catch { /* اسکنر نباید جریان را بشکند */ }
  }
  // ممیزی فقط در حالت‌های پرخطر (سرنخ اسکنر یا متنِ آلودهٔ خود شاگرد) —
  // در حالت پاک ۸-۱۰ ثانیهٔ ممیزی حذف می‌شود و فیدبک حدوداً دو برابر سریع‌تر می‌رسد
  const risky = findings.length > 0 || (full ? studentTextHasOutOfScope(text, full.tenseStatus) : false)
  let auditApplied = false
  if (risky) {
    const audit = await auditDailyFeedback(feedback, full ? full.scopeDigest : groundingText, findings, {
      teacherId: opts.teacherId ?? student.teacherId ?? null,
      studentId: student.id,
    })
    if (audit.revised && audit.revised !== feedback) { feedback = audit.revised; auditApplied = true }
    if (audit.score != null) score = audit.score
  }

  // ——— آخرین لایهٔ دفاعی (نسخهٔ ۱۱): حذف قطعی جمله‌های متخلفِ باقی‌مانده ———
  if (full) {
    try {
      const remaining = scanOutOfScopeSpanish(feedback, text, full.tenseStatus)
      if (remaining.length) feedback = stripOutOfScopeSentences(feedback, full.tenseStatus) || feedback
    } catch { /* بی‌اهمیت */ }
  }

  // ——— یادداشت تدریس‌نشده: تضمین قطعی (نسخهٔ ۱۲) — حتی اگر ممیز آن را حذف کرده باشد ———
  if (full && !feedback.includes('📌') && studentTextHasOutOfScope(text, full.tenseStatus)) {
    feedback = `${feedback}\n\n📌 ${NOT_TAUGHT_STD}`
  }

  const meta = JSON.stringify({
    score,
    corrections: (r.data.corrections || []).filter((c) => c && c.wrong && c.right).slice(0, 12),
    strengths: (r.data.strengths || []).slice(0, 3),
    teacherNote,
    // گزارش راستی‌آزمایی نسخهٔ ۱۱ — شفافیت کامل برای استاد
    verify,
    // ممیزی نسخهٔ ۱۲ — اجرا/اثر (شفافیت برای استاد)
    audit: { ran: risky, applied: auditApplied },
  })

  return { id: r.id, score, feedback, teacherNote, meta }
}

/**
 * تمرین شخصی از روی غلط‌های واقعی متن‌های روزانهٔ شاگرد (نسخهٔ ۹).
 * الگوهای خطا را از aiMeta متن‌های اخیر می‌خواند و در محدودهٔ تدریس‌شدهٔ شاگرد تکلیف تمرینی می‌سازد.
 * action='homework' دارد → خروجی مستقیم قابل اعمال به‌صورت تکلیف واقعی است.
 */
export async function genPersonalPractice(studentId: string, teacherId?: string | null) {
  const scope = await buildStudentScope(studentId, teacherId ?? null)
  if (!scope) throw new Error('شاگرد پیدا نشد')

  const rows = await db.dailyText.findMany({
    where: { studentId, status: 'feedbacked' },
    orderBy: { at: 'desc' }, take: 10,
    select: { aiMeta: true },
  })
  const corrections: { wrong: string; right: string; why: string }[] = []
  for (const row of rows) {
    try {
      const m = JSON.parse(row.aiMeta || 'null') as { corrections?: { wrong?: string; right?: string; why?: string }[] } | null
      if (m?.corrections) {
        for (const c of m.corrections) {
          if (c?.wrong && c?.right) corrections.push({ wrong: String(c.wrong), right: String(c.right), why: String(c.why || '') })
        }
      }
    } catch { /* بی‌اهمیت */ }
  }

  const patternLines = corrections
    .slice(0, 15)
    .map((c) => `• «${c.wrong}» ← «${c.right}» — ${c.why}`)
    .join('\n')
  const topics = scope.allowedTopics.slice(0, 10).join('؛ ')

  // نیازهای واقعی شاگرد (نسخهٔ ۱۰) — تکلیف باز/مرور واژه/تمرین هفته
  let needsBlock = ''
  try {
    const needs = await buildStudentNeeds(studentId)
    if (needs?.block) needsBlock = `\n\n${needs.block}`
  } catch { /* بی‌اهمیت */ }

  const r = await aiJson<{ title: string; items: string[] }>({
    kind: 'personal_practice',
    teacherId: teacherId ?? scope.student.teacherId ?? null,
    studentId,
    action: 'homework',
    system: BASE_ES,
    schemaHint: '{"title":"عنوان کوتاه فارسی","items":["آیتم تمرین (اسپانیایی + ترجمهٔ فارسی)"]}',
    prompt: `یک تکلیف تمرین شخصی برای شاگرد ${scope.student.name} (سطح ${scope.student.level}) طراحی کن.

${patternLines ? `الگوهای خطای واقعیِ اخیرِ این شاگرد (از فیدبک متن‌های روزانه‌اش):\n${patternLines}` : 'خطای ثبت‌شده‌ای از متن‌های روزانه‌اش موجود نیست — تمرین تثبیتی از مباحث تدریس‌شده بساز.'}${needsBlock}

مباحث تدریس‌شدهٔ مجاز: ${topics || 'فقط ساده‌ترین مباحث مقدماتی (سلام، معرفی خود، حاضرِ ser/estar/tener، اعداد)'}
${scope.forbiddenTenses.length ? `ممنوع (هنوز تدریس نشده — هیچ آیتمی از این ساختارها نساز): ${scope.forbiddenTenses.map((t) => t.fa).join('، ')}` : ''}

۴ تا ۶ آیتم عملی: هر آیتم دقیقاً روی یکی از الگوهای خطای بالا (یا مباحث تدریس‌شده) تمرین بدهد — ترکیبی از جای‌خالی، جمله‌سازی و ترجمه. هر آیتم اسپانیایی + ترجمهٔ فارسی. عنوان کوتاه فارسی باشد. فقط JSON.`,
    temperature: 0.55,
    maxTokens: 1000,
  })

  // ——— فیلتر سخت (نسخهٔ ۱۱): هیچ آیتمی نه ساختار تدریس‌نشده تمرین دهد نه واژهٔ خارج از دامنه داشته باشد ———
  let practiceCorpus = new Set<string>()
  try { practiceCorpus = await buildStudentVocabCorpus(scope, studentId) } catch { /* بی‌اهمیت */ }
  const vocabOn = practiceCorpus.size >= 25
  const itemPasses = (it: unknown): boolean => {
    const s = String(it || '')
    if (scanOutOfScopeSpanish(s, '', scope.tenseStatus).length > 0) return false
    if (vocabOn && vocabCheckFails(s, practiceCorpus, 3)) return false
    return true
  }
  if (Array.isArray(r.data.items)) {
    const badItems = r.data.items.filter((it) => !itemPasses(it))
    const goodItems = r.data.items.filter((it) => itemPasses(it))
    if (badItems.length && goodItems.length < 2) {
      // یک بازتولید اصلاحی — آیتم‌های جایگزین فقط از محدودهٔ تدریس‌شده
      try {
        const fix = await aiJson<{ title: string; items: string[] }>({
          kind: 'personal_practice_fix',
          teacherId: teacherId ?? scope.student.teacherId ?? null,
          studentId,
          action: 'homework',
          system: BASE_ES,
          schemaHint: '{"title":"عنوان کوتاه فارسی","items":["آیتم تمرین (اسپانیایی + ترجمهٔ فارسی)"]}',
          prompt: `این آیتم‌های تمرین برای شاگرد ${scope.student.name} از ساختارهای تدریس‌نشده استفاده می‌کنند:\n${badItems.map((i) => `• ${String(i).slice(0, 120)}`).join('\n')}\nساختارهای ممنوع: ${scope.forbiddenTenses.map((t) => t.fa).join('، ')}\nمباحث تدریس‌شدهٔ مجاز: ${topics || 'مقدماتی'}\n\nهمین تعداد آیتم جایگزین بساز که فقط از مباحث تدریس‌شده استفاده کنند و همان الگوهای خطا را تمرین بدهند. فقط JSON.`,
          temperature: 0.5,
          maxTokens: 900,
        })
        const fixGood = (fix.data.items || []).filter((it) => itemPasses(it))
        if (fixGood.length >= 2) {
          return { id: fix.id, data: { title: fix.data.title || r.data.title || 'تمرین شخصی', items: fixGood.slice(0, 8) }, output: JSON.stringify({ title: fix.data.title || r.data.title || 'تمرین شخصی', items: fixGood.slice(0, 8) }) }
        }
      } catch { /* بازتولید نباید جریان را بشکند */ }
    }
    if (goodItems.length >= 1) {
      const data = { title: r.data.title || 'تمرین شخصی', items: goodItems.slice(0, 8) }
      return { id: r.id, data, output: JSON.stringify(data) }
    }
  }

  return r
}
