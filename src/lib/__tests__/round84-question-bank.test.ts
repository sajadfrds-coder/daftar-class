import { describe, test, expect } from 'bun:test'

import {
  PORTABLE_VERSION,
  BANK_FORMAT,
  EXAM_FORMAT,
  IMPORT_MAX_ITEMS,
  EXAM_IMPORT_MAX_QUESTIONS,
  normalizePortableQuestion,
  questionDedupKey,
  dedupNorm,
  planQuestionImport,
  parsePortablePayload,
  buildBankExport,
  buildExamExport,
  planExamImport,
  portableFilename,
  type PortableExamPayload,
} from '../question-bank-core'

// دور ۸۴ — قفل‌های هستهٔ خالصِ بانک سؤال: نرمال‌سازی، حذفِ تکراری، سقف‌ها،
// قالبِ تبادلی (bank/exam) و برنامهٔ ورودِ آزمون (بندِ ۸۴ نقشهٔ راه).

const EXPORT_AT = new Date('2026-12-29T08:00:00.000Z')

describe('normalizePortableQuestion (نرمال و اعتبارسنجی)', () => {
  test('mc سالم: گزینه‌ها/پاسخ/دسته سر جایشان', () => {
    const r = normalizePortableQuestion({
      text: 'معنی "casa" چیست؟',
      type: 'mc',
      category: 'vocab',
      level: 'A1',
      options: ['خانه ', ' خواب', 'کتاب', '', 'ماشین'],
      answer: 'خانه',
      explanation: 'واژهٔ خانه',
      tags: 'اسپانیایی، خانه',
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value).toEqual({
      text: 'معنی "casa" چیست؟',
      type: 'mc',
      category: 'vocab',
      level: 'A1',
      options: ['خانه', 'خواب', 'کتاب', 'ماشین'],
      answer: 'خانه',
      explanation: 'واژهٔ خانه',
      tags: 'اسپانیایی، خانه',
    })
  })

  test('mc با کمتر از ۲ گزینه رد می‌شود؛ بیشتر از ۶ برش می‌خورد', () => {
    expect(normalizePortableQuestion({ text: 'x', type: 'mc', options: ['تنها'], answer: 'تنها' }).ok).toBe(false)
    const r = normalizePortableQuestion({
      text: 'x',
      type: 'mc',
      options: ['۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸'],
      answer: '۱',
    })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.options!.length).toBe(6)
  })

  test('سؤال عینیِ بی‌پاسخ رد می‌شود؛ تشریحیِ بی‌پاسخ مجاز است', () => {
    expect(normalizePortableQuestion({ text: 'x', type: 'blank' }).ok).toBe(false)
    expect(normalizePortableQuestion({ text: 'x', type: 'tf' }).ok).toBe(false)
    const open = normalizePortableQuestion({ text: 'دربارهٔ خودت بنویس', type: 'open' })
    expect(open.ok).toBe(true)
    if (open.ok) expect(open.value.answer).toBeNull()
  })

  test('متنِ خالی/غیرشیء رد می‌شود؛ متنِ بلند برشِ ۱۰۰۰', () => {
    expect(normalizePortableQuestion({ text: '   ' }).ok).toBe(false)
    expect(normalizePortableQuestion(null).ok).toBe(false)
    expect(normalizePortableQuestion('سؤال').ok).toBe(false)
    const long = normalizePortableQuestion({ text: 'ا'.repeat(1005), type: 'open' })
    if (long.ok) expect(long.value.text.length).toBe(1000)
  })

  test('نوعِ ناشناس → mc و بدونِ گزینه رد می‌شود (هم‌سلوک با bulk_add)', () => {
    expect(normalizePortableQuestion({ text: 'x', type: 'unknown' }).ok).toBe(false)
  })

  test('نوعِ ناشناس با گزینهٔ معتبر → mc معتبر؛ سقف‌ها برقرار', () => {
    const r = normalizePortableQuestion({
      text: 'x',
      type: 'unknown',
      category: 'whatever',
      options: ['الف', 'ب'],
      answer: 'ب'.repeat(250),
      explanation: 'ک'.repeat(1200),
      tags: 'ت'.repeat(300),
      level: 'ل'.repeat(80),
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.type).toBe('mc')
    expect(r.value.category).toBe('mixed')
    expect(r.value.answer!.length).toBe(200)
    expect(r.value.explanation!.length).toBe(1000)
    expect(r.value.tags!.length).toBe(200)
    expect(r.value.level!.length).toBe(50)
  })
})

describe('questionDedupKey / dedupNorm (هویتِ سؤال)', () => {
  test('فاصله/علائم/حرفِ بزرگ هویت را نمی‌شکنند', () => {
    expect(dedupNorm('  Qué   es CASA?!  ')).toBe(dedupNorm('que es casa'))
    expect(questionDedupKey({ text: 'Qué es casa?', type: 'mc' })).toBe(questionDedupKey({ text: 'que es casa', type: 'mc' }))
  })

  test('نوعِ متفاوت = هویتِ متفاوت؛ اعراب و نشانه‌های فارسی پاک می‌شوند', () => {
    expect(questionDedupKey({ text: 'x', type: 'mc' })).not.toBe(questionDedupKey({ text: 'x', type: 'tf' }))
    expect(dedupNorm('مَن، چیست؟')).toBe(dedupNorm('من چیست'))
    expect(dedupNorm('español')).toBe(dedupNorm('espanol'))
  })
})

describe('planQuestionImport (برنامهٔ ورودِ بانک)', () => {
  const existingKeys = [questionDedupKey({ text: 'سؤالِ موجود', type: 'mc' })]
  const q = (text: string, over: Record<string, unknown> = {}) => ({ text, type: 'mc', options: ['الف', 'ب'], answer: 'الف', ...over })

  test('مخلوطِ سالم/تکراری/خراب: شمارش‌ها دقیق و ترتیبِ حفظ می‌شود', () => {
    const plan = planQuestionImport(
      [q('جدید ۱'), q('سؤالِ موجود'), { text: '' }, q('جدید ۲'), q('جدید ۱')],
      existingKeys
    )
    expect(plan.accepted.map((x) => x.text)).toEqual(['جدید ۱', 'جدید ۲'])
    expect(plan.duplicateCount).toBe(2) // یکی مقابلِ بانک، یکی داخلِ دسته
    expect(plan.rejected).toEqual([{ index: 2, reason: 'متن سؤال خالی است' }])
    expect(plan.overLimitCount).toBe(0)
  })

  test('سقفِ ۵۰۰: فراترها شمرده می‌شوند ولی ساخته نمی‌شوند', () => {
    const items = Array.from({ length: IMPORT_MAX_ITEMS + 7 }, (_, i) => q(`س${i}`))
    const plan = planQuestionImport(items, [])
    expect(plan.accepted.length).toBe(IMPORT_MAX_ITEMS)
    expect(plan.overLimitCount).toBe(7)
  })

  test('دستهٔ خالی → همه ردشده و هیچ accepted نیست', () => {
    const plan = planQuestionImport([], existingKeys)
    expect(plan.accepted).toEqual([])
    expect(plan.duplicateCount).toBe(0)
    expect(plan.rejected).toEqual([])
  })
})

describe('parsePortablePayload (پارسِ فایلِ تبادلی)', () => {
  test('JSON خراب / ساختار غلط / فرمتِ بیگانه / نسخهٔ دیگر / سؤال‌های نامعتبر', () => {
    expect(parsePortablePayload('not json', 'bank').ok).toBe(false)
    expect(parsePortablePayload('[1,2]', 'bank').ok).toBe(false)
    expect(parsePortablePayload(JSON.stringify({ format: 'other-app', version: 1, questions: [] }), 'bank').ok).toBe(false)
    expect(parsePortablePayload(JSON.stringify({ format: BANK_FORMAT, version: 99, questions: [] }), 'bank').ok).toBe(false)
    expect(parsePortablePayload(JSON.stringify({ format: BANK_FORMAT, version: PORTABLE_VERSION }), 'bank').ok).toBe(false)
  })

  test('آزمونِ بی‌عنوان رد می‌شود؛ فایلِ سالمِ بانک و آزمون می‌گذرد', () => {
    const badExam = { format: EXAM_FORMAT, version: PORTABLE_VERSION, exam: {}, questions: [] }
    expect(parsePortablePayload(JSON.stringify(badExam), 'exam').ok).toBe(false)

    const bank = parsePortablePayload(JSON.stringify({ format: BANK_FORMAT, version: PORTABLE_VERSION, questions: [{ text: 'x' }] }), 'bank')
    expect(bank.ok).toBe(true)

    const exam = parsePortablePayload(JSON.stringify({ format: EXAM_FORMAT, version: PORTABLE_VERSION, exam: { title: 'آزمون' }, questions: [] }), 'exam')
    expect(exam.ok).toBe(true)
  })

  test('قالبِ اشتباه برای مقصدِ اشتباه — فایلِ آزمون با مقصدِ bank رد می‌شود', () => {
    const examFile = { format: EXAM_FORMAT, version: PORTABLE_VERSION, exam: { title: 'x' }, questions: [] }
    expect(parsePortablePayload(JSON.stringify(examFile), 'bank').ok).toBe(false)
  })
})

describe('buildBankExport / buildExamExport (خروجی)', () => {
  const row = (over: Partial<typeof dummy> = {}) => ({ ...dummy, ...over })
  const dummy = {
    text: 'سؤال',
    type: 'mc',
    category: 'vocab',
    level: 'A1',
    options: JSON.stringify(['الف', 'ب']),
    answer: 'الف',
    explanation: null as string | null,
    tags: null as string | null,
  }

  test('خروجیِ بانک: شمارش، options پارس‌شده، exportedAt ISO', () => {
    const payload = buildBankExport([row(), row({ text: 'دوم' })], EXPORT_AT)
    expect(payload.format).toBe(BANK_FORMAT)
    expect(payload.version).toBe(PORTABLE_VERSION)
    expect(payload.count).toBe(2)
    expect(payload.exportedAt).toBe('2026-12-29T08:00:00.000Z')
    expect(payload.questions[0].options).toEqual(['الف', 'ب'])
  })

  test('optionsِ خرابِ db خروجی را نمی‌شکند — null می‌شود', () => {
    const payload = buildBankExport([row({ options: '{not-json' })], EXPORT_AT)
    expect(payload.questions[0].options).toBeNull()
  })

  test('خروجیِ آزمون: ترتیبِ سؤال‌ها = ترتیبِ ورودیِ داده‌شده (نه بانک)', () => {
    const payload = buildExamExport(
      { title: 'آزمونِ پایان', kind: 'final', level: 'B1', durationMin: 45, shuffle: true, showAnswers: false },
      [row({ text: 'س۱' }), row({ text: 'س۲' }), row({ text: 'س۳' })],
      EXPORT_AT
    )
    expect(payload.format).toBe(EXAM_FORMAT)
    expect(payload.exam).toEqual({ title: 'آزمونِ پایان', kind: 'final', level: 'B1', durationMin: 45, shuffle: true, showAnswers: false })
    expect(payload.questions.map((x) => x.text)).toEqual(['س۱', 'س۲', 'س۳'])
  })
})

describe('planExamImport (برنامهٔ ورودِ آزمون)', () => {
  const existingKeyToId = { [questionDedupKey({ text: 'موجود', type: 'mc' })]: 'q-existing' }
  const payload = (over: Record<string, unknown> = {}, questions: unknown[] = []): PortableExamPayload => ({
    format: EXAM_FORMAT,
    version: PORTABLE_VERSION,
    exportedAt: '2026-12-29T08:00:00.000Z',
    exam: { title: 'آزمونِ واردی', kind: 'quiz', durationMin: 30, ...over },
    questions,
  })
  const q = (text: string, over: Record<string, unknown> = {}) => ({ text, type: 'mc', options: ['الف', 'ب'], answer: 'الف', ...over })

  test('عنوانِ خالی رد می‌شود؛ kindِ ناشناس → quiz؛ durationMinِ نامعتبر → null', () => {
    expect(planExamImport(payload({ title: ' ' }), {}).ok).toBe(false)
    const r = planExamImport(payload({ kind: 'nope', durationMin: 0, shuffle: true, showAnswers: true }, [q('تازه')]), {})
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.exam.kind).toBe('quiz')
    expect(r.value.exam.durationMin).toBeNull()
    expect(r.value.exam.shuffle).toBe(true)
    expect(r.value.exam.showAnswers).toBe(true)
    expect(r.value.createdCount).toBe(1)
  })

  test('تکراری به idِ موجود ارجاع می‌شود؛ تکراریِ داخلِ فایل دوبار نمی‌سازد', () => {
    const r = planExamImport(payload({}, [q('موجود'), q('تازه'), q('تازه')]), existingKeyToId)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.items[0]).toEqual({ question: expect.anything(), existingId: 'q-existing' })
    expect(r.value.createdCount).toBe(1) // فقط «تازه»
    expect(r.value.duplicateCount).toBe(2) // موجودِ بانک + دفعهٔ دومِ تازه
    expect(r.value.items.length).toBe(2)
  })

  test('سقفِ ۵۰ سؤال در آزمونِ واردی', () => {
    const qs = Array.from({ length: EXAM_IMPORT_MAX_QUESTIONS + 3 }, (_, i) => q(`س${i}`))
    const r = planExamImport(payload({}, qs), {})
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.items.length).toBe(EXAM_IMPORT_MAX_QUESTIONS)
    expect(r.value.overLimitCount).toBe(3)
  })

  test('سؤالِ خرابِ وسط فایل با شمارهٔ ایندکس گزارش می‌شود و بقیه می‌آیند', () => {
    const r = planExamImport(payload({}, [q('سالم'), { text: '' }, q('دوم')]), {})
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.rejected).toEqual([{ index: 1, reason: 'متن سؤال خالی است' }])
    expect(r.value.createdCount).toBe(2)
  })
})

describe('portableFilename (نامِ فایلِ دانلود)', () => {
  test('کاراکترهای ممنوع جایگزین و برشِ ۴۰ + مُهرِ روز', () => {
    const name = portableFilename('bank', 'آزمون پایان/ترم ۱', EXPORT_AT)
    expect(name).toBe('bank-آزمون پایان-ترم ۱-2026-12-29.json')
    expect(portableFilename('exam', '', EXPORT_AT)).toBe('exam-export-2026-12-29.json')
  })
})
