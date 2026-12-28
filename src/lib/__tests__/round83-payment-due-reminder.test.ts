import { describe, test, expect } from 'bun:test'

import {
  pickPaymentDueReminders,
  dueOffsetDays,
  type PaymentDueRow,
  type DueStage,
} from '../payment-reminder-core'
import { tehranInstant, tehranMidnight, tehranDayKey } from '../tz'

// دور ۸۳ — قفل‌های هستهٔ خالصِ یادآورِ پرداختِ پیش از سررسید (بندِ ۸۳ نقشهٔ راه).
// همهٔ زمان‌ها با tehranInstant ساخته می‌شوند — مستقل از ساعتِ پروسس (درسِ round75).

const NOW = tehranInstant(2026, 12, 29, 9, 0) // ۰۹:۰۰ تهرانِ ۲۹ دسامبر

/** سررسیدِ «۱۰:۰۰ دیوارِ تهران» در n روزِ تقویمیِ تهران نسبت به NOW */
const dueAt = (n: number) => new Date(tehranMidnight(NOW).getTime() + n * 86_400_000 + 10 * 3_600_000)

const row = (id: string, n: number, over: Partial<PaymentDueRow> = {}): PaymentDueRow => ({
  id,
  amount: 1_500_000,
  dueAt: dueAt(n),
  studentName: 'Ali',
  studentChatId: 'chat-student',
  parentChatId: 'chat-parent',
  ...over,
})

describe('dueOffsetDays (روزِ تقویمیِ تهران)', () => {
  test('هم‌ارزیِ ساده: ۰ / +۳ / −۱', () => {
    expect(dueOffsetDays(dueAt(0), NOW)).toBe(0)
    expect(dueOffsetDays(dueAt(3), NOW)).toBe(3)
    expect(dueOffsetDays(dueAt(-1), NOW)).toBe(-1)
  })

  test('مرزِ ماه و سال با tehranInstant (ماهِ یک‌مبنا)', () => {
    const now = tehranInstant(2026, 12, 29, 9)
    const due = tehranInstant(2027, 1, 2, 10)
    expect(dueOffsetDays(due, now)).toBe(4)
  })

  test('کلیدِ روزِ تهران با UTC ثابت (+03:30) — مرزِ نیمه‌شب', () => {
    expect(tehranDayKey(new Date('2026-03-21T00:00:00Z'))).toBe('2026-03-21')
    expect(tehranDayKey(new Date('2026-03-20T20:30:00Z'))).toBe('2026-03-21') // 00:00 تهرانِ فردا
  })
})

describe('انتخابِ مرحله (پنجره‌های یک‌بارمصرف)', () => {
  test('۳ روزِ مانده → soon؛ ۲ و ۱ روز → هیچ', () => {
    expect(pickPaymentDueReminders([row('p', 3)], NOW, {}).map((r) => r.stage)).toEqual(['soon'])
    expect(pickPaymentDueReminders([row('p', 2)], NOW, {})).toEqual([])
    expect(pickPaymentDueReminders([row('p', 1)], NOW, {})).toEqual([])
  })

  test('سررسیدِ امروز → today؛ فردا → هیچ', () => {
    expect(pickPaymentDueReminders([row('p', 0)], NOW, {}).map((r) => r.stage)).toEqual(['today'])
    expect(pickPaymentDueReminders([row('p', 1)], NOW, {})).toEqual([])
  })

  test('گذشته: −۱ تا −۷ → overdue؛ −۸ → خارجِ پنجره', () => {
    expect(pickPaymentDueReminders([row('p', -1)], NOW, {}).map((r) => r.stage)).toEqual(['overdue'])
    expect(pickPaymentDueReminders([row('p', -7)], NOW, {}).map((r) => r.stage)).toEqual(['overdue'])
    expect(pickPaymentDueReminders([row('p', -8)], NOW, {})).toEqual([])
  })
})

describe('تشدیدِ یک‌طرفه و ضد-ارسالِ دوباره', () => {
  test('soon فرستاده‌شده در همان پنجره تکرار نمی‌شود', () => {
    const sent: Record<string, DueStage> = { p: 'soon' }
    expect(pickPaymentDueReminders([row('p', 3)], NOW, sent)).toEqual([])
  })

  test('escalate: soon → today → overdue مجاز؛ برگشت یا تکرار ممنوع', () => {
    const afterSoon: Record<string, DueStage> = { p: 'soon' }
    expect(pickPaymentDueReminders([row('p', 0)], NOW, afterSoon).map((r) => r.stage)).toEqual(['today'])
    const afterToday: Record<string, DueStage> = { p: 'today' }
    expect(pickPaymentDueReminders([row('p', 0)], NOW, afterToday)).toEqual([])
    const afterOverdue: Record<string, DueStage> = { p: 'overdue' }
    expect(pickPaymentDueReminders([row('p', -1)], NOW, afterOverdue)).toEqual([])
  })

  test('پرداختِ بدونِ مرحلهٔ قبلی، overdue را در اولین اجرای پنجره می‌گیرد', () => {
    expect(pickPaymentDueReminders([row('p', -3)], NOW, {}).map((r) => r.stage)).toEqual(['overdue'])
  })
})

describe('متن‌ها — مبلغِ فارسی، تاریخِ جلالی، جایِ نام', () => {
  test('متنِ شاگرد: مبلغ و تاریخ هست، نام نیست (خودش است)', () => {
    const [r] = pickPaymentDueReminders([row('p', 3)], NOW, {})
    expect(r!.studentText).toContain('۱,۵۰۰,۰۰۰ تومان')
    expect(r!.studentText).toContain('تومان')
    expect(r!.studentText).not.toContain('Ali')
    expect(r!.parentText).toContain('Ali')
    expect(r!.studentText).toContain('<b>')
  })

  test('تاریخِ سررسید با formatJalali در متن‌ها برابر است', () => {
    const [r] = pickPaymentDueReminders([row('p', 3)], NOW, {})
    expect(r!.studentText).toContain('تا <b>')
    expect(r!.parentText).toContain('تا <b>')
  })

  test('overdue: خطِ استاد با نام و «در انتظار»؛ soon/today خطِ استاد ندارند', () => {
    const [over] = pickPaymentDueReminders([row('p', -1)], NOW, {})
    expect(over!.teacherLine).toContain('Ali')
    expect(over!.teacherLine).toContain('در انتظار')
    expect(pickPaymentDueReminders([row('p', 3)], NOW, {})[0]!.teacherLine).toBeNull()
    expect(pickPaymentDueReminders([row('p', 0)], NOW, {})[0]!.teacherLine).toBeNull()
  })

  test('نامِ از قبل escape شده دست‌نخورده می‌ماند (شست در مرزِ فرستنده)', () => {
    const [r] = pickPaymentDueReminders([row('p', 0, { studentName: 'Ali &lt;b&gt;' })], NOW, {})
    expect(r!.parentText).toContain('Ali &lt;b&gt;')
    expect(r!.parentText).not.toContain('<b>Ali')
  })

  test('هر دو چتِ تهی هم تصمیم می‌سازد (خطِ استاد پوشش می‌دهد)', () => {
    const [r] = pickPaymentDueReminders(
      [row('p', -1, { studentChatId: null, parentChatId: null })],
      NOW,
      {},
    )
    expect(r!.studentChatId).toBeNull()
    expect(r!.parentChatId).toBeNull()
    expect(r!.teacherLine).not.toBeNull()
  })
})
