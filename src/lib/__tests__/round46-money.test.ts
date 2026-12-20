/**
 * دور ۴۶ — قفلِ کران‌بندی مبلغ:
 *
 *  - paymentCreateSchema / expenseCreateSchema: مبلغ باید positive و finite
 *    و ≤ 1e12 باشد — 1e300 (تایپ اشتباه) جمعِ بدهی/هزینه را در float64 به
 *    سمت Infinity می‌برد (همان الگوی حفرهٔ score دور ۳۵)
 *  - apply سینک: مبلغ ردیفِ ورودی از peer با همان سقف کلمپ می‌شود تا
 *    ردیف فاسد از نمونهٔ دیگر هم بدهی را خراب نکند
 */
import { test, expect } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { paymentCreateSchema, expenseCreateSchema } from '../api-schemas'

test('round46: اسکیمای پرداخت مبلغ 1e300 و منفی را رد می‌کند', () => {
  expect(paymentCreateSchema.safeParse({ studentId: 's1', amount: 1e300 }).success).toBe(false)
  expect(paymentCreateSchema.safeParse({ studentId: 's1', amount: -5000 }).success).toBe(false)
  expect(paymentCreateSchema.safeParse({ studentId: 's1', amount: Number.NaN }).success).toBe(false)
  // مرز: دقیقاً سقف مجاز است، یک ریال بیشتر نه
  expect(paymentCreateSchema.safeParse({ studentId: 's1', amount: 1e12 }).success).toBe(true)
  expect(paymentCreateSchema.safeParse({ studentId: 's1', amount: 1e12 + 1 }).success).toBe(false)
})

test('round46: اسکیمای هزینه همان کران‌ها را دارد', () => {
  expect(expenseCreateSchema.safeParse({ title: 'اجاره', amount: 1e300 }).success).toBe(false)
  expect(expenseCreateSchema.safeParse({ title: 'اجاره', amount: 2_500_000 }).success).toBe(true)
})

test('round46: مبلغ رشته‌ای فارسی/هزارگان همچنان پذیرفته می‌شود', () => {
  // جداکنندهٔ هزارگان عربی/فارسی ٬ در کلاس حذفِ transform است (نقطه نیست)
  const fa = paymentCreateSchema.safeParse({ studentId: 's1', amount: '۲٬۵۰۰٬۰۰۰' })
  expect(fa.success).toBe(true)
  if (fa.success) expect(fa.data.amount).toBe(2500000)
})

test('round46: فرمول کلمپ سینک با سقف اسکیما همسو است', () => {
  // همان عبارتِ کلمپ در applySyncPayload (payments/expenses) — هر دو باید
  // Number || 0 را کلمپ کنند؛ حذف کلمپ را در منبع می‌شماریم
  const src = readFileSync(join(import.meta.dir, '..', '..', '..', 'src/lib/sync.ts'), 'utf8')
  const clamps = src.match(/Math\.min\(Math\.max\(Number\(x\.amount\) \|\| 0, 0\), 1e12\)/g) ?? []
  expect(clamps.length).toBe(2)
  // دیگر «amount بدون کلمپ» در apply سینک نمانده باشد
  const bare = (src.match(/amount: Number\(x\.amount\) \|\| 0/g) ?? [])
  expect(bare).toEqual([])
})
