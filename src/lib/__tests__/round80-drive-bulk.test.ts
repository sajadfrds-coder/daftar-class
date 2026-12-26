/**
 * دور ۸۰ — قفل‌های هستهٔ میز کارِ درایو + ارسال گروهی:
 *
 *  Pure (بدون هیچ I/O): ماتریسِ ارسال گروهی (شاگرد × فایل — یکتاسازی،
 *  ترتیبِ شاگرد-محور، شمارش‌ها و جمعِ بایت)، خطِ پیشرفتِ فارسی،
 *  اعتبارسنجیِ ورودی (شاگرد/فایل/سقفِ ماتریس)، پارسِ امنِ فرمِ group-JSON،
 *  پارس/اعتبارسنجیِ کنش‌های صف (retry | retry-all-dead | purge | drain)،
 *  وصلهٔ زنده‌کردنِ کارِ مرده و همهٔ فرمatterهای فارسی (بایت/نوع/جهت/هدف/منبع).
 */
import { test, expect, describe } from 'bun:test'
import {
  planBulkSend,
  progressLine,
  validateBulkInput,
  parseBulkTargets,
  parseOutboxAction,
  retryPatchFor,
  formatBytes,
  kindMeta,
  directionMeta,
  outboxStateMeta,
  targetLabel,
  sourceLabel,
} from '../drive-bulk-core'

describe('دور ۸۰ — planBulkSend (ماتریس شاگرد × فایل)', () => {
  test('ماتریس کامل: هر فایل به هر شاگرد — ترتیب شاگرد-محور', () => {
    const p = planBulkSend(['s1', 's2'], [
      { name: 'a.pdf', size: 100 },
      { name: 'b.mp3', size: 50 },
    ])
    expect(p.totalJobs).toBe(4)
    expect(p.studentCount).toBe(2)
    expect(p.fileCount).toBe(2)
    expect(p.totalBytes).toBe(150)
    // اول همهٔ فایل‌های شاگرد اول — پیشرفتِ خطی برای استاد
    expect(p.jobs.map((j) => j.studentId)).toEqual(['s1', 's1', 's2', 's2'])
    expect(p.jobs.map((j) => j.fileName)).toEqual(['a.pdf', 'b.mp3', 'a.pdf', 'b.mp3'])
  })

  test('یکتاسازی: شاگردِ تکراری و فایلِ هم‌نامِ هم‌حجم فقط یک‌بار', () => {
    const p = planBulkSend(['s1', 's1', ''], [
      { name: 'a.pdf', size: 10 },
      { name: 'a.pdf', size: 10 },
      { name: 'a.pdf', size: 999 },
    ])
    expect(p.studentCount).toBe(1)
    expect(p.fileCount).toBe(2) // هم‌نام ولی حجمِ متفاوت = فایلِ متفاوت
    expect(p.totalJobs).toBe(2)
    expect(p.totalBytes).toBe(1009)
  })

  test('خالی‌ها: ماتریس خالی', () => {
    const p = planBulkSend([], [])
    expect(p.jobs).toEqual([])
    expect(p.totalJobs).toBe(0)
    expect(p.totalBytes).toBe(0)
  })
})

describe('دور ۸۰ — progressLine', () => {
  test('با نام: «۳ از ۱۲ — سارا» با ارقام فارسی', () => {
    expect(progressLine(3, 12, 'سارا')).toBe('۳ از ۱۲ — سارا')
  })
  test('بدون نام', () => {
    expect(progressLine(0, 5)).toBe('۰ از ۵')
  })
  test('منفی‌ها قفل می‌شوند به صفر', () => {
    expect(progressLine(-2, -4)).toBe('۰ از ۰')
  })
})

describe('دور ۸۰ — validateBulkInput', () => {
  test('معتبر = بدون خطا', () => {
    expect(validateBulkInput(['s1'], [{ name: 'a.pdf', size: 10 }])).toEqual([])
    expect(validateBulkInput(['s1', 's2', 's3'], [{ name: 'a.pdf', size: 10 }, { name: 'b.pdf', size: 10 }])).toEqual([])
  })
  test('بدون شاگرد / بدون فایل معتبر', () => {
    expect(validateBulkInput([], [{ name: 'a.pdf', size: 10 }])).toContain('حداقل یک شاگرد را انتخاب کن')
    expect(validateBulkInput(['s1'], [])).toContain('حداقل یک فایل معتبر انتخاب کن')
    expect(validateBulkInput([''], [{ name: '', size: 0 }])).toHaveLength(2)
  })
  test('سقف ماتریس: ۲۰۱ شاگرد یا بیش از ۴۰۰ کار', () => {
    const many: string[] = Array.from({ length: 201 }, (_, i) => `s${i}`)
    const errs = validateBulkInput(many, [{ name: 'a.pdf', size: 1 }])
    expect(errs).toContain('در هر مرحله حداکثر ۲۰۰ شاگرد')
    // ۲۰۰ شاگرد × ۳ فایل = ۶۰۰ کار > ۴۰۰
    const errs2 = validateBulkInput(many.slice(0, 200), [
      { name: 'a.pdf', size: 1 },
      { name: 'b.pdf', size: 1 },
      { name: 'c.pdf', size: 1 },
    ])
    expect(errs2).toContain('حجمِ کاریِ انتخاب (شاگرد × فایل) بیش از حد بزرگ است — در دو مرحله بفرست')
  })
})

describe('دور ۸۰ — parseBulkTargets (فرم گروهی)', () => {
  test('JSON معتبر', () => {
    const r = parseBulkTargets('["a","b"]')
    expect(r.ids).toEqual(['a', 'b'])
    expect(r.error).toBeUndefined()
  })
  test('غیر JSON / غیر آرایه / خالی', () => {
    expect(parseBulkTargets('oops').error).toBe('قالبِ شاگردها نامعتبر است')
    expect(parseBulkTargets('{"a":1}').error).toBe('قالبِ شاگردها نامعتبر است')
    expect(parseBulkTargets('[]').error).toBe('شاگردهای مقصد را انتخاب کن')
    expect(parseBulkTargets(undefined).error).toBe('شاگردهای مقصد را انتخاب کن')
  })
  test('سقف ۲۰۰ شاگرد', () => {
    const big = JSON.stringify(Array.from({ length: 201 }, (_, i) => `s${i}`))
    expect(parseBulkTargets(big).error).toBe('در هر مرحله حداکثر ۲۰۰ شاگرد')
  })
  test('عناصر خالی پاک می‌شوند', () => {
    const r = parseBulkTargets('["a","","b"]')
    expect(r.ids).toEqual(['a', 'b'])
  })
})

describe('دور ۸۰ — parseOutboxAction (کنش‌های صف)', () => {
  test('چهار کنشِ معتبر', () => {
    expect(parseOutboxAction({ action: 'drain' }).action).toEqual({ kind: 'drain' })
    expect(parseOutboxAction({ action: 'purge' }).action).toEqual({ kind: 'purge' })
    expect(parseOutboxAction({ action: 'retry-all-dead' }).action).toEqual({ kind: 'retry-all-dead' })
    const r = parseOutboxAction({ action: 'retry', jobIds: ['j1', 'j2'] })
    expect(r.action).toEqual({ kind: 'retry', jobIds: ['j1', 'j2'] })
  })
  test('کنش نامعتبر / بدون jobIds', () => {
    expect(parseOutboxAction({}).error).toBeTruthy()
    expect(parseOutboxAction({ action: 'nuke' }).error).toContain('کنشِ ناشناخته')
    expect(parseOutboxAction({ action: 'retry' }).error).toBe('شناسهٔ کارها را بده')
    expect(parseOutboxAction({ action: 'retry', jobIds: [] }).error).toBe('شناسهٔ کارها را بده')
    expect(parseOutboxAction({ action: 'retry', jobIds: 'j1' }).error).toBe('شناسهٔ کارها را بده')
  })
  test('retry فقط ۱۰۰ شناسهٔ اول را می‌گیرد (محافظ)', () => {
    const ids = Array.from({ length: 150 }, (_, i) => `j${i}`)
    const r = parseOutboxAction({ action: 'retry', jobIds: ids })
    expect(r.action?.kind === 'retry' && r.action.jobIds.length).toBe(100)
  })
})

describe('دور ۸۰ — retryPatchFor (وصلهٔ زنده‌کردن)', () => {
  test('dead برداشته می‌شود و nextTryAt همین حالا می‌شود', () => {
    const now = new Date('2026-12-27T10:00:00Z')
    const patch = retryPatchFor({ id: 'j1', attempts: 5 }, now)
    expect(patch.dead).toBe(false)
    expect(patch.deadAt).toBeNull()
    expect(patch.nextTryAt).toBe(now)
    expect(String(patch.lastError)).toContain('۵')
  })
})

describe('دور ۸۰ — فرمatterهای فارسی', () => {
  test('formatBytes', () => {
    expect(formatBytes(0)).toBe('۰ بایت')
    expect(formatBytes(512)).toBe('۵۱۲ بایت')
    expect(formatBytes(1024)).toContain('کیلوبایت')
    expect(formatBytes(3 * 1024 * 1024)).toContain('مگابایت')
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toContain('گیگابایت')
    expect(formatBytes(-5)).toBe('۰ بایت')
  })
  test('kindMeta — برچسب و کلاس رنگ', () => {
    expect(kindMeta('homework').label).toBe('تکلیف')
    expect(kindMeta('audio').label).toBe('صوت')
    expect(kindMeta('image').label).toBe('عکس')
    expect(kindMeta('feedback').label).toBe('بازخورد')
    expect(kindMeta('document').label).toBe('سند')
    expect(kindMeta('weird-unknown').label).toBe('سند')
    for (const k of ['homework', 'audio', 'image', 'feedback', 'document']) {
      expect(kindMeta(k).badge).toContain('border-')
    }
  })
  test('directionMeta / outboxStateMeta / targetLabel / sourceLabel', () => {
    expect(directionMeta('outbound').label).toBe('ارسالِ من')
    expect(directionMeta('inbound').label).toBe('دریافتی')
    expect(outboxStateMeta('pending').label).toBe('در صف')
    expect(outboxStateMeta('dead').label).toBe('مرده')
    expect(outboxStateMeta('sent').label).toBe('رسیده')
    expect(targetLabel('studentMirror')).toContain('پوشهٔ تکلیف')
    expect(targetLabel('studentInbox')).toContain('Recibidos')
    expect(targetLabel('other')).toBe('other')
    expect(sourceLabel('panel')).toBe('پنل')
    expect(sourceLabel('telegram')).toBe('ربات')
    expect(sourceLabel('api')).toBe('API')
  })
})
