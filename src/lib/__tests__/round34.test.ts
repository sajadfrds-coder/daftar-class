/**
 * تست‌های واحد — دور ۳۴ (مرحلهٔ ۳۰ ممیزی).
 * پوشش: تخصیص پکیج مالی (هستهٔ خالص)، جلالی، LWW سینک، حضور و غیاب،
 * موتور محدودهٔ AI و اسکیماهای zod مسیرهای نوشتن.
 * اجرا: bun test (bun:test داخلی است — نیازی به نصب نیست).
 */
import { describe, expect, test } from 'bun:test'

// ————— ۱) مالی: تخصیص پکیج (allocatePackageCoverage) —————
import { allocatePackageCoverage } from '../finance'

describe('allocatePackageCoverage', () => {
  const D = (s: string) => new Date(s)

  test('جلسات به‌ترتیب خرید پکیج‌ها پر می‌شوند', () => {
    const out = allocatePackageCoverage(
      [
        { id: 'p1', sessionsCount: 2, expiresAt: null },
        { id: 'p2', sessionsCount: 2, expiresAt: null },
      ],
      [
        { id: 's1', date: D('2026-01-01') },
        { id: 's2', date: D('2026-01-08') },
        { id: 's3', date: D('2026-01-15') },
      ]
    )
    expect(out[0]).toEqual({ id: 'p1', usedSessionIds: ['s1', 's2'], status: 'finished' })
    expect(out[1]).toEqual({ id: 'p2', usedSessionIds: ['s3'], status: 'active' })
  })

  test('پکیج منقضی فقط جلساتِ پیش از انقضا را می‌پوشاند (دور ۱۵)', () => {
    const out = allocatePackageCoverage(
      [{ id: 'p1', sessionsCount: 5, expiresAt: D('2026-01-10') }],
      [
        { id: 's1', date: D('2026-01-01') },
        { id: 's2', date: D('2026-01-20') }, // بعد از انقضا
      ],
      D('2026-01-15').getTime()
    )
    expect(out[0].usedSessionIds).toEqual(['s1'])
    expect(out[0].status).toBe('expired')
  })

  test('جلسهٔ بعد از انقضای پکیج اول به پکیج دوم نمی‌رود مگر خودش نپوشانده باشد', () => {
    // s2 بعد از انقضای p1 است؛ حلقهٔ p1 می‌شکند و p2 (بدون انقضا) همان s2 را می‌گیرد
    const out = allocatePackageCoverage(
      [
        { id: 'p1', sessionsCount: 3, expiresAt: D('2026-01-10') },
        { id: 'p2', sessionsCount: 3, expiresAt: null },
      ],
      [
        { id: 's1', date: D('2026-01-01') },
        { id: 's2', date: D('2026-01-20') },
      ],
      D('2026-01-15').getTime()
    )
    expect(out[0].usedSessionIds).toEqual(['s1'])
    expect(out[1].usedSessionIds).toEqual(['s2'])
  })

  test('بدون جلسه: پکیج فعال active می‌ماند و منقضی expired می‌شود', () => {
    const now = D('2026-06-01').getTime()
    const out = allocatePackageCoverage(
      [
        { id: 'p1', sessionsCount: 4, expiresAt: null },
        { id: 'p2', sessionsCount: 4, expiresAt: D('2026-05-01') },
      ],
      [],
      now
    )
    expect(out[0].status).toBe('active')
    expect(out[1].status).toBe('expired')
  })

  test('ظرفیت صفر: هیچ جلسه‌ای مصرف نمی‌شود', () => {
    const out = allocatePackageCoverage(
      [{ id: 'p0', sessionsCount: 0, expiresAt: null }],
      [{ id: 's1', date: D('2026-01-01') }]
    )
    expect(out[0].usedSessionIds).toEqual([])
    expect(out[0].status).toBe('finished')
  })
})

// ————— ۲) جلالی —————
import { formatJalali, getJalaliParts, jalaliToDate, faDigits } from '../jalali'

describe('jalali', () => {
  test('سال نود‌وپنج: ۲۰ مارس ۲۰۱۶ = ۱/۱/۱۳۹۵', () => {
    const p = getJalaliParts(new Date('2016-03-20T00:00:00Z'))
    expect([p.jy, p.jm, p.jd]).toEqual([1395, 1, 1])
  })

  test('برگشت تاریخ: ۱/۱/۱۳۹۵ همان روز است', () => {
    const back = jalaliToDate(1395, 1, 1)
    expect(getJalaliParts(back).jy).toBe(1395)
    expect(getJalaliParts(back).jm).toBe(1)
    expect(getJalaliParts(back).jd).toBe(1)
  })

  test('faDigits ارقام فارسی می‌سازد', () => {
    expect(faDigits('123')).toBe('۱۲۳')
  })

  test('formatJalali با صفرهای پیش‌رو', () => {
    const s = formatJalali(new Date('2016-03-20T00:00:00Z'))
    expect(s).toContain('۱۳۹۵')
  })
})

// ————— ۳) LWW سینک —————
import { lwwFilter } from '../sync'

describe('lwwFilter (LWW سینک)', () => {
  // ردیف‌های فرستنده از JSON.parse می‌آیند → مُهرها رشته‌اند، نه Date
  const D = (s: string) => s

  test('مُهر جدیدترِ فرستنده برنده است', async () => {
    const { keep, stale } = await lwwFilter(
      [{ id: 'a', updatedAt: D('2026-02-02T00:00:00.000Z') }],
      [{ id: 'a', updatedAt: new Date('2026-02-01T00:00:00.000Z') }]
    )
    expect(keep).toHaveLength(1)
    expect(stale).toHaveLength(0)
  })

  test('مُهر قدیمی‌ترِ فرستنده رد می‌شود', async () => {
    const { keep, stale } = await lwwFilter(
      [{ id: 'a', updatedAt: D('2026-01-01T00:00:00.000Z') }],
      [{ id: 'a', updatedAt: new Date('2026-02-01T00:00:00.000Z') }]
    )
    expect(keep).toHaveLength(0)
    expect(stale).toHaveLength(1)
  })

  test('ردیف جدید (ناموجود محلی) قبول است', async () => {
    const { keep } = await lwwFilter(
      [{ id: 'b', updatedAt: D('2026-01-01T00:00:00.000Z') }],
      [{ id: 'a', updatedAt: new Date('2026-01-01T00:00:00.000Z') }]
    )
    expect(keep).toHaveLength(1)
    expect(keep[0].id).toBe('b')
  })

  test('بدون مُهر: محلی برنده (stale)', async () => {
    const { keep, stale } = await lwwFilter(
      [{ id: 'a' }],
      [{ id: 'a', updatedAt: new Date('2026-01-01T00:00:00.000Z') }]
    )
    expect(keep).toHaveLength(0)
    expect(stale).toHaveLength(1)
  })

  test('تساوی بدون fetchTied: محلی برنده (پیش‌فرض امن)', async () => {
    const { keep, stale } = await lwwFilter(
      [{ id: 'a', updatedAt: D('2026-01-01T00:00:00.000Z') }],
      [{ id: 'a', updatedAt: new Date('2026-01-01T00:00:00.000Z') }]
    )
    expect(keep).toHaveLength(0)
    expect(stale).toHaveLength(1)
  })

  test('offset همتا: مُهرِ جلوترِ فرستنده با جبران کجی ساعت رد می‌شود', async () => {
    // فرستنده ۱ ساعت جلوست؛ مُهر ۳۰ دقیقه‌ایِ جلوتر در واقع قدیمی‌تر است
    const { keep, stale } = await lwwFilter(
      [{ id: 'a', updatedAt: D('2026-01-01T01:30:00.000Z') }],
      [{ id: 'a', updatedAt: new Date('2026-01-01T01:00:00.000Z') }],
      { offsetMs: 3600_000 }
    )
    expect(keep).toHaveLength(0)
    expect(stale).toHaveLength(1)
  })
})

// ————— ۴) حضور و غیاب —————
import { attendanceLabel } from '../attendance'
import { ATTENDANCE_STATUSES, ATTENDANCE_LABELS } from '../attendance-shared'

describe('attendance', () => {
  test('برچسب‌های فارسی هر چهار وضعیت', () => {
    expect(attendanceLabel('present')).toContain('به‌موقع')
    expect(attendanceLabel('late')).toContain('تأخیر')
    expect(attendanceLabel('absent')).toContain('غیبت')
    expect(attendanceLabel('excused')).toContain('موجه')
  })

  test('وضعیت نامعتبر/خالی → ثبت نشده', () => {
    expect(attendanceLabel(null)).toContain('ثبت نشده')
    expect(attendanceLabel('bogus')).toContain('ثبت نشده')
  })

  test('لیست وضعیت‌ها و برچسب‌ها هم‌ترازند', () => {
    for (const s of ATTENDANCE_STATUSES) {
      expect(ATTENDANCE_LABELS[s]).toBeTruthy()
    }
    expect(ATTENDANCE_STATUSES).toHaveLength(4)
  })
})

// ————— ۵) موتور محدودهٔ AI —————
import { scanOutOfScopeSpanish, computeTenseStatus, studentTextHasOutOfScope, SCOPE_RULE_STRICT } from '../ai/scope'

describe('scope engine', () => {
  test('متن با زمانِ تدریس‌نشده flag می‌خورد', () => {
    const tenseStatus = computeTenseStatus('') // هیچ جزوه‌ای نیست → هیچ زمانی مجاز نیست
    expect(studentTextHasOutOfScope('Ayer comí paella en casa.', tenseStatus)).toBe(true)
  })

  test('متن حالِ ساده با هستهٔ خالی از زمان‌های تدریس‌نشده تمیز است', () => {
    const tenseStatus = computeTenseStatus('')
    // جملهٔ حال ساده — indefinido morph (comí) ندارد
    expect(studentTextHasOutOfScope('Como paella todos los días.', tenseStatus)).toBe(false)
  })

  test('اسکن out-of-scope: pretérito را پیدا می‌کند', () => {
    // فیدبک واژهٔ «estuve» را آموزش می‌دهد؛ متن خود شاگرد فقط «Hola» است → نقض
    const findings = scanOutOfScopeSpanish('Estuve muy cansado.', 'Hola señor.', computeTenseStatus(''))
    expect(findings.length).toBeGreaterThan(0)
  })

  test('ثابت قانون محدوده واحد موجود و بریده نشده', () => {
    expect(SCOPE_RULE_STRICT).toContain('قاعدهٔ محدوده')
    expect(SCOPE_RULE_STRICT.length).toBeGreaterThan(50)
  })
})

// ————— ۶) اسکیماهای zod مسیرهای نوشتن —————
import { taskCreateSchema, studentCreateSchema, sessionCreateSchema, paymentCreateSchema } from '../api-schemas'

describe('api-schemas (zod)', () => {
  test('تکلیف: آیتم متنی ساده و شیئی هر دو قبول‌اند', () => {
    const r = taskCreateSchema.safeParse({
      studentId: 's1', title: 'تمرین اول',
      items: ['خواندن', { text: 'نوشتن', difficulty: 2 }],
    })
    expect(r.success).toBe(true)
    if (r.success) {
      expect(r.data.items).toHaveLength(2)
      expect(r.data.items[0].difficulty).toBeNull()
      expect(r.data.items[1].difficulty).toBe(2)
    }
  })

  test('تکلیف بدون عنوان رد می‌شود با پیام فارسی', () => {
    const r = taskCreateSchema.safeParse({ studentId: 's1', title: '   ', items: ['x'] })
    expect(r.success).toBe(false)
    if (!r.success) expect(r.error.issues[0].message).toBe('عنوان تکلیف را بنویس')
  })

  test('تکلیف بدون آیتم رد می‌شود', () => {
    const r = taskCreateSchema.safeParse({ studentId: 's1', title: 'x', items: [] })
    expect(r.success).toBe(false)
  })

  test('تکلیف با چند شاگرد: studentIds نرمال می‌شود', () => {
    const r = taskCreateSchema.safeParse({
      studentIds: ['a', 'b'], title: 'x', items: ['y'],
    })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.studentIds).toEqual(['a', 'b'])
  })

  test('شاگرد: ایمیل نامعتبر رد می‌شود', () => {
    const r = studentCreateSchema.safeParse({ name: 'علی', email: 'not-an-email' })
    expect(r.success).toBe(false)
  })

  test('شاگرد: کلید خانوادگی فاصله‌ها را به خط تیره می‌برد', () => {
    const r = studentCreateSchema.safeParse({ name: 'علی', familyKey: 'خانواده یک' })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.familyKey).toBe('خانواده-یک')
  })

  test('جلسه: مدت زیر ۵ دقیقه رد می‌شود', () => {
    const r = sessionCreateSchema.safeParse({ studentId: 's1', durationMin: 3, topics: 'گرامر' })
    expect(r.success).toBe(false)
    if (!r.success) expect(r.error.issues[0].message).toBe('مدت کلاس معتبر نیست')
  })

  test('جلسه: رشتهٔ عددی durationMin قبول می‌شود (فرم‌های قدیمی)', () => {
    const r = sessionCreateSchema.safeParse({ studentId: 's1', durationMin: '60', topics: 'گرامر' })
    expect(r.success).toBe(true)
  })

  test('پرداخت: مبلغ رقامی فارسی با جداکننده قبول و نرمال می‌شود', () => {
    const r = paymentCreateSchema.safeParse({ studentId: 's1', amount: '۱٬۵۰۰٬۰۰۰' })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.amount).toBe(1500000)
  })

  test('پرداخت: مبلغ صفر/منفی رد می‌شود', () => {
    expect(paymentCreateSchema.safeParse({ studentId: 's1', amount: 0 }).success).toBe(false)
    expect(paymentCreateSchema.safeParse({ studentId: 's1', amount: -5 }).success).toBe(false)
  })
})

// ————— ۷) تیکِ راهنما: خروجی اعداد بزرگ فارسی —————
import { faDigits as fa2 } from '../jalali'
describe('faDigits', () => {
  test('اعداد بزرگ بدون نقطهٔ شناور', () => {
    expect(fa2(1500000)).toBe('۱۵۰۰۰۰۰')
  })
})
