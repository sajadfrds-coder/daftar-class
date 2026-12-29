/**
 * دور ۸۴ (بندِ ۸۴ نقشهٔ راه) — بانک سؤال: import/export قابل‌حمل.
 *
 * شکافِ پرشده: بانک سؤال و آزمون از فاز ۲ زنده بودند ولی هیچ راهِ حملی نداشتند —
 * bulk_addِ قبلی بدونِ حذفِ تکراری (هر بارِ paste یک نسخهٔ دوبله می‌ساخت)،
 * بدونِ سقفِ آیتم و بدونِ گزارشِ خطا بود؛ خروجیِ بانک/آزمون هم اصلاً وجود نداشت.
 *
 * قالبِ تبادلی (version 1):
 *   بانک:  { format: 'daftar-class-question-bank', version, exportedAt, count, questions[] }
 *   آزمون: { format: 'daftar-class-exam', version, exportedAt, exam{...}, questions[] }
 *
 * هستهٔ خالص — بدونِ db/rbac؛ مسیرها HttpError خودشان را از reasonها می‌سازند.
 * هویتِ سؤال برای حذفِ تکراری = نوع + متنِ نرمال‌شده (هم‌سلوک با normTextِ exams.ts).
 */

export const PORTABLE_VERSION = 1
export const BANK_FORMAT = 'daftar-class-question-bank'
export const EXAM_FORMAT = 'daftar-class-exam'

export const QUESTION_CATEGORIES: string[] = ['vocab', 'grammar', 'listening', 'reading', 'placement', 'culture', 'mixed']
export const QUESTION_TYPES: string[] = ['mc', 'tf', 'blank', 'open']
export const EXAM_KINDS: string[] = ['quiz', 'placement', 'survey', 'final']

/** سقف ورود گروهی بانک (ضدِ بدنهٔ بزرگ و لوپِ بی‌سقفِ bulk_addِ قبلی) */
export const IMPORT_MAX_ITEMS = 500
/** سقف سؤال در هر آزمونِ واردشده — هم‌ترازِ سقفِ شناسه‌های آرشیو دور ۸۲ (۵۰) */
export const EXAM_IMPORT_MAX_QUESTIONS = 50
/** حداکثر ردیفِ ردشده‌ای که در پاسخِ مسیر گزارش می‌شود */
export const REPORT_MAX_REJECTED = 20

export interface PortableQuestion {
  text: string
  type: string
  category: string
  level: string | null
  options: string[] | null
  answer: string | null
  explanation: string | null
  tags: string | null
}

export interface ImportRejection {
  index: number
  reason: string
}

export interface ImportPlan {
  accepted: PortableQuestion[]
  /** تکراریِ ردشده — هم داخلِ دسته، هم مقابلِ بانکِ موجود */
  duplicateCount: number
  rejected: ImportRejection[]
  /** فراتر از سقفِ IMPORT_MAX_ITEMS — ساخته نمی‌شوند ولی شمرده می‌شوند */
  overLimitCount: number
}

export interface BankExportRow {
  text: string
  type: string
  category: string
  level: string | null
  options: string | null
  answer: string | null
  explanation: string | null
  tags: string | null
}

export interface PortableBankPayload {
  format: string
  version: number
  exportedAt: string
  count: number
  questions: PortableQuestion[]
}

export interface PortableExamMeta {
  title: string
  kind?: string
  level?: string | null
  durationMin?: number | null
  shuffle?: boolean
  showAnswers?: boolean
  status?: string
}

export interface PortableExamPayload {
  format: string
  version: number
  exportedAt: string
  exam: PortableExamMeta
  questions: PortableQuestion[]
}

export interface ExamImportPlan {
  exam: {
    title: string
    kind: string
    level: string | null
    durationMin: number | null
    shuffle: boolean
    showAnswers: boolean
  }
  /** به ترتیبِ فایل — هر آیتم یا idِ موجودِ بانک را برمی‌گرداند یا باید ساخته شود */
  items: { question: PortableQuestion; existingId: string | null }[]
  createdCount: number
  duplicateCount: number
  rejected: ImportRejection[]
  overLimitCount: number
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: string }

/** پارس امن گزینه‌ها — JSON خراب نباید خروجی/ورودی را بشکند (هم‌سلوک با exams.ts) */
function safeParseOptions(json: string | null): string[] | null {
  if (!json) return null
  try {
    const arr = JSON.parse(json) as unknown
    return Array.isArray(arr) ? arr.map((x) => String(x)).filter(Boolean).slice(0, 6) : null
  } catch {
    return null
  }
}

const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670]/g
const PUNCT = /[¡!¿?.,;:،؛؟]/g

/** نرمالِ متن برای تشخیصِ تکراری — هم‌سلوک با normTextِ exams.ts (اعراب + علائم + فاصله) */
export function dedupNorm(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(ARABIC_DIACRITICS, '')
    .replace(PUNCT, '')
    .replace(/\s+/g, ' ')
    .replace(/á/g, 'a')
    .replace(/é/g, 'e')
    .replace(/í/g, 'i')
    .replace(/ó/g, 'o')
    .replace(/ú/g, 'u')
    .replace(/ñ/g, 'n')
    .replace(/ü/g, 'u')
}

/** هویتِ سؤال: نوع + متنِ نرمال‌شده (دسته عمداً بی‌اثر — همان متن با دستهٔ دیگر هم تکراری است) */
export function questionDedupKey(q: { text: string; type: string }): string {
  return `${q.type}::${dedupNorm(q.text)}`
}

/**
 * نرمال‌سازی و اعتبارسنجیِ یک سؤالِ خام — همان قواعدِ add (فاز ۲):
 * متن ≤۱۰۰۰، mc حداقل ۲ گزینه (سقف ۶)، سؤالِ عینیِ بی‌پاسخ ممنوع،
 * دسته/نوعِ ناشناس به پیش‌فرض می‌افتد (هم‌سلوک با bulk_addِ قبلی).
 */
export function normalizePortableQuestion(raw: unknown): ParseResult<PortableQuestion> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, reason: 'سؤال باید شیء باشد' }
  }
  const r = raw as Record<string, unknown>
  const text = String(r.text ?? '').trim()
  if (!text) return { ok: false, reason: 'متن سؤال خالی است' }
  const type = QUESTION_TYPES.includes(String(r.type ?? '')) ? String(r.type) : 'mc'
  const category = QUESTION_CATEGORIES.includes(String(r.category ?? '')) ? String(r.category) : 'mixed'
  const levelRaw = r.level != null ? String(r.level).trim() : ''
  const level = levelRaw ? levelRaw.slice(0, 50) : null

  let options: string[] | null = null
  if (type === 'mc') {
    const opts = Array.isArray(r.options) ? r.options.map((o) => String(o).trim()).filter(Boolean) : []
    if (opts.length < 2) return { ok: false, reason: 'سؤال چندگزینه‌ای حداقل ۲ گزینه می‌خواهد' }
    options = opts.slice(0, 6)
  }
  const answer = String(r.answer ?? '').trim()
  if (type !== 'open' && !answer) return { ok: false, reason: 'سؤال عینی بدون پاسخ — پاسخ درست را بنویس' }
  const explanation = String(r.explanation ?? '').trim() || null
  const tags = String(r.tags ?? '').trim() || null

  return {
    ok: true,
    value: {
      text: text.slice(0, 1000),
      type,
      category,
      level,
      options,
      answer: type !== 'open' ? answer.slice(0, 200) : answer ? answer.slice(0, 200) : null,
      explanation: explanation ? explanation.slice(0, 1000) : null,
      tags: tags ? tags.slice(0, 200) : null,
    },
  }
}

/**
 * برنامهٔ ورودِ گروهی: نرمال + حذفِ تکراری (داخلِ دسته و مقابلِ کلیدهایِ بانکِ موجود)
 * + سقفِ ۵۰۰ + گزارشِ خطای آیتم‌به‌آیتم. هیچ نوشتنِ db ندارد — مسیرها می‌سازند.
 */
export function planQuestionImport(rawItems: unknown[], existingKeys: Iterable<string>): ImportPlan {
  const seen = new Set(existingKeys)
  const plan: ImportPlan = { accepted: [], duplicateCount: 0, rejected: [], overLimitCount: 0 }
  for (let i = 0; i < rawItems.length; i++) {
    if (i >= IMPORT_MAX_ITEMS) {
      plan.overLimitCount++
      continue
    }
    const norm = normalizePortableQuestion(rawItems[i])
    if (!norm.ok) {
      plan.rejected.push({ index: i, reason: norm.reason })
      continue
    }
    const key = questionDedupKey(norm.value)
    if (seen.has(key)) {
      plan.duplicateCount++
      continue
    }
    seen.add(key)
    plan.accepted.push(norm.value)
  }
  return plan
}

/** پارسِ فایلِ تبادلی (متنی) — format/version/ساختار را پیش از هر نوشتنِ db قفل می‌کند */
export function parsePortablePayload(
  text: string,
  expected: 'bank' | 'exam'
): ParseResult<PortableBankPayload | PortableExamPayload> {
  let obj: unknown
  try {
    obj = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'محتوای فایل JSON معتبر نیست' }
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    return { ok: false, reason: 'ساختار فایل متعلق به دفتر کلاس نیست' }
  }
  const o = obj as Record<string, unknown>
  const wantFormat = expected === 'bank' ? BANK_FORMAT : EXAM_FORMAT
  if (o.format !== wantFormat) return { ok: false, reason: 'این فایل خروجیِ بانک/آزمونِ دفتر کلاس نیست' }
  if (o.version !== PORTABLE_VERSION) return { ok: false, reason: 'نسخهٔ قالبِ فایل پشتیبانی نمی‌شود' }
  const questions = o.questions
  if (!Array.isArray(questions)) return { ok: false, reason: 'فهرست سؤال‌ها در فایل نامعتبر است' }
  if (expected === 'exam') {
    const exam = o.exam
    if (typeof exam !== 'object' || exam === null || Array.isArray(exam)) {
      return { ok: false, reason: 'فرادادهٔ آزمون در فایل نیست' }
    }
    if (!String((exam as Record<string, unknown>).title ?? '').trim()) {
      return { ok: false, reason: 'عنوان آزمون در فایل نیست' }
    }
  }
  return { ok: true, value: o as unknown as PortableBankPayload & PortableExamPayload }
}

/** خروجیِ بانک — snapshot کاملِ متن/گزینه/پاسخ/تگ‌ها به ترتیبِ ورودی */
export function buildBankExport(rows: BankExportRow[], exportedAt: Date): PortableBankPayload {
  return {
    format: BANK_FORMAT,
    version: PORTABLE_VERSION,
    exportedAt: exportedAt.toISOString(),
    count: rows.length,
    questions: rows.map((q) => ({
      text: q.text,
      type: q.type,
      category: q.category,
      level: q.level,
      options: safeParseOptions(q.options),
      answer: q.answer,
      explanation: q.explanation,
      tags: q.tags,
    })),
  }
}

/** خروجیِ آزمون — فراداده + snapshot سؤال‌ها به «ترتیبِ questionIds» (نه ترتیبِ بانک) */
export function buildExamExport(
  exam: { title: string; kind: string; level: string | null; durationMin: number | null; shuffle: boolean; showAnswers: boolean },
  orderedQuestions: BankExportRow[],
  exportedAt: Date
): PortableExamPayload {
  return {
    format: EXAM_FORMAT,
    version: PORTABLE_VERSION,
    exportedAt: exportedAt.toISOString(),
    exam: {
      title: exam.title,
      kind: exam.kind,
      level: exam.level,
      durationMin: exam.durationMin,
      shuffle: exam.shuffle,
      showAnswers: exam.showAnswers,
    },
    questions: orderedQuestions.map((q) => ({
      text: q.text,
      type: q.type,
      category: q.category,
      level: q.level,
      options: safeParseOptions(q.options),
      answer: q.answer,
      explanation: q.explanation,
      tags: q.tags,
    })),
  }
}

/**
 * برنامهٔ ورودِ آزمون: فرادادهٔ پاک‌شده + سؤال‌ها به ترتیبِ فایل؛
 * تکراری‌ها به idِ موجودِ بانک اشاره می‌کنند (بازمی‌گردند) و فقطِ جدیدها ساخته می‌شوند.
 * آزمونِ واردشده در مسیر همیشه «پیش‌نویس» می‌آید — توکنِ تازه می‌گیرد و تلاش‌ها حمل نمی‌شوند.
 */
export function planExamImport(
  payload: PortableExamPayload,
  existingKeyToId: Record<string, string>
): ParseResult<ExamImportPlan> {
  const meta = payload.exam
  const title = String(meta.title ?? '').trim()
  if (!title) return { ok: false, reason: 'عنوان آزمون در فایل نیست' }
  const durationRaw = Number(meta.durationMin)
  const durationMin = Number.isFinite(durationRaw) && durationRaw > 0 ? Math.max(1, Math.round(durationRaw)) : null
  const levelRaw = meta.level != null ? String(meta.level).trim() : ''

  const plan: ExamImportPlan = {
    exam: {
      title: title.slice(0, 200),
      kind: EXAM_KINDS.includes(String(meta.kind ?? '')) ? String(meta.kind) : 'quiz',
      level: levelRaw ? levelRaw.slice(0, 50) : null,
      durationMin,
      shuffle: meta.shuffle === true,
      showAnswers: meta.showAnswers === true,
    },
    items: [],
    createdCount: 0,
    duplicateCount: 0,
    rejected: [],
    overLimitCount: 0,
  }
  const seenInPayload = new Set<string>()
  for (let i = 0; i < payload.questions.length; i++) {
    if (i >= EXAM_IMPORT_MAX_QUESTIONS) {
      plan.overLimitCount++
      continue
    }
    const norm = normalizePortableQuestion(payload.questions[i])
    if (!norm.ok) {
      plan.rejected.push({ index: i, reason: norm.reason })
      continue
    }
    const key = questionDedupKey(norm.value)
    const existingId = existingKeyToId[key] ?? null
    if (existingId || seenInPayload.has(key)) {
      plan.duplicateCount++
      if (!existingId) continue // تکراریِ داخلِ خودِ فایل — دفعهٔ دوم نمی‌سازد
      plan.items.push({ question: norm.value, existingId })
      continue
    }
    seenInPayload.add(key)
    plan.items.push({ question: norm.value, existingId: null })
    plan.createdCount++
  }
  return { ok: true, value: plan }
}

/** نامِ فایلِ دانلود: عنوانِ ضد-کاراکترِ ممنوع + مُهرِ روز */
export function portableFilename(prefix: string, title: string, at: Date): string {
  const safe = title.replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 40) || 'export'
  return `${prefix}-${safe}-${at.toISOString().slice(0, 10)}.json`
}
