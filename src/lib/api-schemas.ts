/**
 * api-schemas — اعتبارسنجی zod برای بدنهٔ APIهای نوشتن.
 *
 * دور ۳۴ (مرحلهٔ ۳۰ ممیزی): مسیرهای نوشتن تا حالا بدنه را با String()/Number()
 * دستی پاک می‌کردند — یک فیلد جاافتاده (مثلاً dueDate خراب) بی‌صدا null می‌شد و
 * بعداً جایی دور می‌شکست. حالا هر مسیرِ نوشتنِ اصلی اول از این اسکیماها
 * می‌گذرد؛ پیام خطا همان فارسیِ قبلی است تا UI چیزی نخورد.
 */
import { z } from 'zod'

/** کوچک‌ترین واحد مشترک: رشتهٔ اختیاری که trim می‌شود و '' → null */
const trimmed = z.string().transform((s) => s.trim())
const trimmedNullable = trimmed.optional().nullable().transform((s) => (s ? s : null))

export const taskCreateSchema = z.object({
  studentIds: z.array(z.string().min(1)).optional(),
  studentId: z.string().min(1).optional(),
  title: trimmed.pipe(z.string().min(1, 'عنوان تکلیف را بنویس')),
  items: z.array(
    z.union([
      z.string().transform((text) => ({ text: text.trim(), difficulty: null as number | null })),
      z.object({
        text: trimmed.pipe(z.string().min(1)),
        difficulty: z.number().int().min(1).max(3).nullish().transform((d) => d ?? null),
      }),
    ])
  ).min(1, 'حداقل یک مورد به چک‌لیست اضافه کن'),
  dueDate: z.coerce.date().nullish(),
  recurring: z.boolean().optional().default(false),
  recurringWeekday: z.number().int().min(0).max(6).nullish(),
  recurringDueDays: z.number().int().min(0).max(14).nullish(),
  pair: z.boolean().optional(),
  dependsOnTaskId: z.string().nullish(),
}).transform((b) => ({ ...b, studentIds: b.studentIds ?? (b.studentId ? [b.studentId] : []) }))

export const studentCreateSchema = z.object({
  name: trimmed.pipe(z.string().min(1, 'نام شاگرد را وارد کن')),
  email: z.string().email('ایمیل معتبر نیست').nullish().or(z.literal('')).transform((v) => (v ? v : null)),
  level: trimmedNullable,
  notes: trimmedNullable,
  birthYear: z.number().int().min(1300).max(1450).nullish(),
  /** تولد شمسی «ماه/روز» — خودِ مسیر فرمت را نرمال می‌کند */
  birthday: z.string().nullish(),
  goal: trimmedNullable,
  materials: trimmedNullable,
  monthlyGoalMinutes: z.number().positive().nullish(),
  parentEmail: z.string().email('ایمیل والد معتبر نیست').nullish().or(z.literal('')).transform((v) => (v ? v : null)),
  familyKey: trimmedNullable,
}).transform((b) => ({ ...b, familyKey: b.familyKey?.replace(/\s+/g, '-') ?? null }))

/** پرداخت — عددِ تومانی مثبت؛ رشتهٔ رقامی هم قبول می‌شود (فرم‌های قدیمی) */
const amount = z.union([z.number(), z.string()]).transform((v) => (typeof v === 'string'
  // جداکننده‌های هزارگان لاتین/فارسی/عربی همه حذف می‌شوند: , ٬ ، و فاصله
  ? Number(v.replace(/[۰-۹,٬،\s]/g, (c) => (/[,٬،\s]/.test(c) ? '' : String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))))
  : v)).pipe(z.number().finite().positive('مبلغ باید عدد مثبت باشد'))

export const paymentCreateSchema = z.object({
  studentId: z.string().min(1, 'شاگرد را انتخاب کن'),
  amount,
  method: z.enum(['cash', 'card', 'transfer', 'gateway']).nullish(),
  note: trimmedNullable,
  paidAt: z.coerce.date().nullish(),
  packageId: z.string().nullish(),
})

export const expenseCreateSchema = z.object({
  title: trimmed.pipe(z.string().min(1, 'عنوان هزینه را بنویس')),
  amount,
  category: trimmedNullable,
  note: trimmedNullable,
  date: z.coerce.date().nullish(),
})

export const sessionCreateSchema = z.object({
  studentId: z.string().min(1, 'شاگرد را انتخاب کن'),
  durationMin: z.coerce.number().int().min(5, 'مدت کلاس معتبر نیست').max(600, 'مدت کلاس معتبر نیست'),
  topics: trimmed.pipe(z.string().min(1, 'موارد تدریس‌شده را بنویس')),
  date: z.coerce.date().nullish(),
  status: z.enum(['held', 'canceled', 'makeup']).optional().default('held'),
  makeupForId: z.string().nullish(),
  groupId: z.string().nullish(),
  billable: z.boolean().optional(),
})
