import { db } from '@/lib/db'
import { randomBytes } from 'crypto'

/**
 * منطق آزمون‌ها (فاز ۲) — ساخت، تصحیح خودکار و تعیین سطح.
 */

export const QUESTION_TYPE_LABELS: Record<string, string> = {
  mc: 'چندگزینه‌ای',
  tf: 'درست/غلط',
  blank: 'جای خالی',
  open: 'تشریحی',
}

export const EXAM_KIND_LABELS: Record<string, string> = {
  quiz: 'آزمون',
  placement: 'تعیین سطح',
  survey: 'نظرسنجی',
  final: 'پایان ترم',
}

export const GRADE_KIND_LABELS: Record<string, string> = {
  exam: 'آزمون',
  quiz: 'کوییز',
  speaking: 'شفاهی',
  writing: 'نگارش',
  homework: 'تکلیف',
  participation: 'مشارکت',
}

export function newExamToken(): string {
  return randomBytes(9).toString('base64url')
}

function normText(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[¡!¿?.,;:]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/á/g, 'a')
    .replace(/é/g, 'e')
    .replace(/í/g, 'i')
    .replace(/ó/g, 'o')
    .replace(/ú/g, 'u')
    .replace(/ñ/g, 'n')
    .replace(/ü/g, 'u')
}

export interface AnsweredQuestion {
  id: string
  type: string
  text: string
  options: string[] | null
  answer: string | null
  given: string | null
  correct: boolean | null // null = تشریحی (تصحیح دستی/AI)
  explanation: string | null
}

/** پارس امن گزینه‌های سؤال — JSON خراب نباید کل تصحیح را بشکند */
function safeParseOptions(json: string): string[] | null {
  try {
    const arr = JSON.parse(json) as unknown
    return Array.isArray(arr) ? (arr as string[]) : null
  } catch {
    return null
  }
}

/** تصحیح خودکار: mc/tf/blank خودکار، open برای استاد یا AI می‌ماند */
export function gradeAttempt(
  questions: { id: string; type: string; text: string; options: string | null; answer: string | null; explanation: string | null }[],
  given: Record<string, string>
): { answered: AnsweredQuestion[]; autoScore: number | null; objectiveCount: number } {
  const answered: AnsweredQuestion[] = questions.map((q) => {
    const g = (given[q.id] ?? '').toString()
    let correct: boolean | null = null
    if (q.type === 'mc') {
      correct = !!q.answer && g === q.answer
    } else if (q.type === 'tf') {
      correct = !!q.answer && g.trim().toLowerCase() === q.answer.trim().toLowerCase()
    } else if (q.type === 'blank') {
      correct = !!q.answer && normText(g) === normText(q.answer)
    }
    return {
      id: q.id,
      type: q.type,
      text: q.text,
      options: q.options ? safeParseOptions(q.options) : null,
      answer: q.answer,
      given: g || null,
      correct,
      explanation: q.explanation,
    }
  })

  const objective = answered.filter((a) => a.correct !== null)
  if (objective.length === 0) return { answered, autoScore: null, objectiveCount: 0 }
  const right = objective.filter((a) => a.correct).length
  return {
    answered,
    autoScore: Math.round((right / objective.length) * 1000) / 10,
    objectiveCount: objective.length,
  }
}

/** سطح پیشنهادی از روی نمرهٔ تعیین سطح و باندهای سطح */
export function suggestLevel(score: number, bandsJson: string | null): string | null {
  if (!bandsJson) return null
  try {
    const bands = JSON.parse(bandsJson) as { min: number; level: string }[]
    const sorted = [...bands].sort((a, b) => b.min - a.min)
    for (const b of sorted) if (score >= b.min) return b.level
    return sorted.length ? sorted[sorted.length - 1].level : null
  } catch {
    return null
  }
}

/**
 * ساخت نمرهٔ GradeEntry خودکار از آزمون (۰-۱۰۰ → نمرهٔ ۲۰) — دور ۱۴، idempotent نسبت به تلاش.
 *
 * پیش از دور ۱۴ هر رأسِ نوشتن یک ردیف تازه می‌ساخت: تحویلِ شاگرد (نمرهٔ
 * خودکار) + تصحیح AI تشریحی‌ها + نمرهٔ دستی استاد → تا سه ردیف برای «یک»
 * آزمون در دفتر نمرات، و میانگینِ کارنامه/گزارش‌ها دو-سه‌برابرِ واقعیت.
 * حالا هر تلاش یک ردیف دارد که در جا به‌روز می‌شود؛ شناسهٔ تلاش در یادداشت
 * با نشانگرِ پایان‌دار قید می‌شود تا یک شناسه پیشوندِ دیگری نشود.
 */
export async function recordGradeFromAttempt(
  studentId: string,
  examTitle: string,
  autoScore: number,
  kind = 'exam',
  attemptId?: string
): Promise<void> {
  const score20 = Math.round((autoScore / 5) * 10) / 10 // 100 → 20
  const marker = attemptId ? `— تلاش:${attemptId}` : null
  if (marker) {
    const existing = await db.gradeEntry.findFirst({
      where: { studentId, note: { endsWith: marker } },
      orderBy: { at: 'desc' },
    })
    if (existing) {
      // همان ردیف به‌روز می‌شود (تاریخ آزمون ثابت می‌ماند؛ updatedAt سینک را جابه‌جا می‌کند)
      await db.gradeEntry.update({ where: { id: existing.id }, data: { score: score20 } })
      return
    }
  }
  await db.gradeEntry.create({
    data: {
      studentId,
      title: examTitle,
      score: score20,
      maxScore: 20,
      kind,
      note: marker ? `ثبت خودکار از آزمون آنلاین ${marker}` : 'ثبت خودکار از آزمون آنلاین',
    },
  })
}

// ————————— فاز ۲ (دور ۵۷) — اعمال مدت آزمون سمت سرور + سقف تلاش مجدد —————————
// مدت آزمون (durationMin) تا حالا فقط به کلاینت داده می‌شد و تایمرِ مرورگر معیار
// بود: تقلب زمانی (بستن تایمر، تحویل بعد از ساعت‌ها) و تلاشِ نامحدود ممکن بود.
// حالا سرور معیار است (شروعِ تلاش مهرِ زمان دارد) و تعداد تلاش هم سقف دارد.

/** سقف تلاش هر شاگرد برای هر آزمون */
export const MAX_EXAM_ATTEMPTS = 5
/** مهلتِ اضافهٔ تحویل برای تأخیر شبکه/هم‌زمانی دکمه و تایمر (ثانیه) */
export const EXAM_SUBMIT_GRACE_SEC = 60

/**
 * آیا تلاشِ در-جریان از مدت آزمون گذشته است؟ خالص و تست‌پذیر.
 * durationMin تهی یعنی آزمونِ بی‌زمان — هرگز منقضی نمی‌شود.
 */
export function examAttemptExpired(
  durationMin: number | null | undefined,
  startedAt: Date,
  now: Date = new Date(),
  graceSec: number = EXAM_SUBMIT_GRACE_SEC
): boolean {
  if (!durationMin || durationMin <= 0) return false
  const elapsedMs = now.getTime() - startedAt.getTime()
  return elapsedMs > (durationMin * 60_000 + graceSec * 1000)
}
