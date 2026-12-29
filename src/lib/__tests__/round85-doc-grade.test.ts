/**
 * دور ۸۵ — چرخهٔ نمرهٔ سند: قفل‌های مرزِ نمره و متنِ اعلان.
 *
 *  نمرهٔ سندِ آزادِ دفتر کل (DriveExchange) — همان مرزِ مسیرِ تکلیف (۱ تا ۵)
 *  برای ذهنِ واحدِ شاگرد؛ دستهٔ گروهی ۵۰تایی؛ بازخورد تا ۲۰۰۰ نویسه؛
 *  متنِ اعلانِ مقاوم که از همان قیفِ دور ۸۴ می‌رود. همهٔ خالص — بدون DB/شبکه.
 */
import { test, expect, describe } from 'bun:test'
import {
  GRADE_MIN,
  GRADE_MAX,
  GRADE_BATCH_MAX_IDS,
  FEEDBACK_MAX_CHARS,
  parseGradeInput,
  gradeMeta,
} from '../drive-bulk-core'
import { buildDocumentGradeHtml } from '../homework-notify'

// ————————— ثابت‌های مرز —————————

describe('دور ۸۵ — ثابت‌های مرزِ نمرهٔ سند', () => {
  test('نمرهٔ ۱ تا ۵ — هم‌قاموسِ quality در مسیرِ تکلیف', () => {
    expect(GRADE_MIN).toBe(1)
    expect(GRADE_MAX).toBe(5)
  })
  test('سقف‌ها: ۵۰ سند در هر دستهٔ گروهی، ۲۰۰۰ نویسه بازخورد', () => {
    expect(GRADE_BATCH_MAX_IDS).toBe(50)
    expect(FEEDBACK_MAX_CHARS).toBe(2000)
  })
})

// ————————— ورودیِ معتبر —————————

describe('دور ۸۵ — parseGradeInput: ورودیِ معتبر', () => {
  test('نمره + بازخورد + اعلانِ پیش‌فرض', () => {
    const r = parseGradeInput({ ids: ['ckabc123'], grade: 4, feedback: 'خیلی خوب بود' })
    expect(r.ok).toBe(true)
    expect(r.ids).toEqual(['ckabc123'])
    expect(r.grade).toBe(4)
    expect(r.feedback).toBe('خیلی خوب بود')
    expect(r.notify).toBe(true)
  })
  test('فقط بازخورد (بدون نمره) معتبر است', () => {
    const r = parseGradeInput({ ids: ['x1'], feedback: 'تلاش خوبی بود' })
    expect(r.ok).toBe(true)
    expect(r.grade).toBeNull()
    expect(r.feedback).toBe('تلاش خوبی بود')
  })
  test('فقط نمره (بدون بازخورد) معتبر است', () => {
    const r = parseGradeInput({ ids: ['x1'], grade: 5 })
    expect(r.ok).toBe(true)
    expect(r.grade).toBe(5)
    expect(r.feedback).toBeNull()
  })
  test('نمرهٔ رشته‌ایِ عددی پذیرفته می‌شود؛ notify:false محترم است', () => {
    const r = parseGradeInput({ ids: ['x1'], grade: '3', notify: false })
    expect(r.ok).toBe(true)
    expect(r.grade).toBe(3)
    expect(r.notify).toBe(false)
  })
  test('نمرهٔ رشتهٔ خالی یعنی غایب (فقط بازخورد)', () => {
    const r = parseGradeInput({ ids: ['x1'], grade: '', feedback: 'متن' })
    expect(r.ok).toBe(true)
    expect(r.grade).toBeNull()
  })
})

// ————————— ورودیِ نامعتبر —————————

describe('دور ۸۵ — parseGradeInput: ردِ نامعتبر', () => {
  test('نه نمره نه بازخورد → خطا', () => {
    const r = parseGradeInput({ ids: ['x1'] })
    expect(r.ok).toBe(false)
    expect(r.error).toContain('نمره یا بازخورد')
  })
  test('نمرهٔ خارج از بازه/اعشاری/ناتعریف/بولی → خطای ۱ تا ۵', () => {
    for (const g of [0, 6, 3.5, -1, 'abc', true, NaN]) {
      const r = parseGradeInput({ ids: ['x1'], grade: g })
      expect(r.ok).toBe(false)
      expect(r.error).toContain('۱ تا ۵')
    }
  })
  test('فهرستِ خالی → خطای انتخاب', () => {
    const r = parseGradeInput({ ids: [], grade: 4 })
    expect(r.ok).toBe(false)
    expect(r.error).toContain('انتخاب')
  })
  test('شناسه‌های نامعتبر جدا می‌شوند', () => {
    const r = parseGradeInput({ ids: ['ok1', '', 'x'.repeat(80), 'ok2'], grade: 4 })
    expect(r.ok).toBe(true)
    expect(r.ids).toEqual(['ok1', 'ok2'])
  })
  test('بیش از ۵۰ شناسه → فقط ۵۰ تای اول', () => {
    const ids = Array.from({ length: 60 }, (_, i) => `id${i}`)
    const r = parseGradeInput({ ids, grade: 4 })
    expect(r.ok).toBe(true)
    expect(r.ids.length).toBe(50)
  })
  test('بازخوردِ بلندتر از ۲۰۰۰ نویسه بریده می‌شود', () => {
    const r = parseGradeInput({ ids: ['x1'], feedback: 'ا'.repeat(3000) })
    expect(r.ok).toBe(true)
    expect(r.feedback?.length).toBe(2000)
  })
  test('بازخوردِ فقط‌فاصله → null؛ بدون نمره → خطا', () => {
    const r = parseGradeInput({ ids: ['x1'], feedback: '   ' })
    expect(r.ok).toBe(false)
  })
})

// ————————— نشانِ نمره —————————

describe('دور ۸۵ — gradeMeta: نشانِ نمره در فهرست', () => {
  test('null → «بی‌نمره»', () => {
    expect(gradeMeta(null).label).toBe('بی‌نمره')
  })
  test('۱ تا ۵ → برچسبِ فارسی + رنگِ دم', () => {
    expect(gradeMeta(1).label).toBe('۱/۵')
    expect(gradeMeta(5).label).toBe('۵/۵')
    expect(gradeMeta(1).badge).toContain('rose')
    expect(gradeMeta(3).badge).toContain('amber')
    expect(gradeMeta(5).badge).toContain('emerald')
  })
})

// ————————— متنِ اعلانِ شاگرد —————————

describe('دور ۸۵ — buildDocumentGradeHtml: کارتِ «سندت بررسی شد»', () => {
  test('نمره و بازخورد هر دو می‌آیند — با رقمِ فارسی', () => {
    const h = buildDocumentGradeHtml({
      studentName: 'سارا',
      fileName: 'Leccion_03.pdf',
      grade: 4,
      feedback: ' conjugación را دوباره مرور کن',
    })
    expect(h).toContain('سندت بررسی شد')
    expect(h).toContain('سارا')
    expect(h).toContain('Leccion_03.pdf')
    expect(h).toContain('۴/۵')
    expect(h).toContain('conjugación')
  })
  test('بدون نمره — خطِ ⭐ نمی‌آید؛ بدون بازخورد — خطِ بازخورد نمی‌آید', () => {
    const noGrade = buildDocumentGradeHtml({ studentName: 'س', fileName: 'a.pdf', grade: null, feedback: 'خوب' })
    expect(noGrade).not.toContain('⭐')
    const noFeedback = buildDocumentGradeHtml({ studentName: 'س', fileName: 'a.pdf', grade: 3, feedback: null })
    expect(noFeedback).not.toContain('بازخوردِ استاد')
  })
  test('قفلِ امنیت — نامِ فایل و نامِ شاگرد HTML-امن می‌شوند', () => {
    const h = buildDocumentGradeHtml({
      studentName: '<script>s</script>',
      fileName: '<b>x</b>.pdf',
      grade: 5,
      feedback: '<img src=x onerror=alert(1)>',
    })
    expect(h).not.toContain('<script>')
    expect(h).not.toContain('<b>x</b>')
    expect(h).not.toContain('<img')
    expect(h).toContain('&lt;script&gt;')
  })
})
