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
  : v)).pipe(z.number().finite().positive('مبلغ باید عدد مثبت باشد')
  // دور ۴۶ — سقف: مبلغِ بدون سقف (مثل 1e300 از تایپ اشتباه) جمعِ بدهی/هزینه را
  // در float64 به سمت Infinity می‌برد — همان الگوی حفرهٔ score دور ۳۵
  .max(1e12, 'مبلغ بیش از حد مجاز است'))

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

// ————— دور ۳۵ — مسیرهای نوشتنِ باقیمانده —————

/** نمرهٔ معدل — score بی‌سقف بود (1e300 می‌رفت DB) و maxScore با NaN بی‌صدا ۲۰ می‌شد */
export const gradeCreateSchema = z.object({
  studentId: z.string().min(1, 'شاگرد را انتخاب کن'),
  title: trimmed.pipe(z.string().min(1, 'عنوان و نمره را درست وارد کن')),
  score: z.coerce.number({ message: 'عنوان و نمره را درست وارد کن' }).finite('عنوان و نمره را درست وارد کن').min(0, 'نمره نمی‌تواند منفی باشد').max(1_000_000, 'نمره بیش از سقف است'),
  maxScore: z.coerce.number({ message: 'سقف نمره را درست وارد کن' }).finite('سقف نمره را درست وارد کن').min(1, 'سقف نمره باید مثبت باشد').max(1_000_000, 'سقف نمره بیش از حد است').optional(),
  kind: z.enum(['exam', 'quiz', 'speaking', 'writing', 'homework', 'participation']).optional(),
  note: trimmed.pipe(z.string().max(500, 'یادداشت بیش از حد بلند است')).nullish(),
  at: z.coerce.date().nullish(),
}).passthrough()

/** کارت واژه — studentChat از توکن، front/back متن اجباری */
export const vocabCreateSchema = z.object({
  front: trimmed.pipe(z.string().min(1, 'متن واژه را بنویس')),
  back: trimmed.pipe(z.string().min(1, 'معنی واژه را بنویس')),
  example: trimmedNullable,
  tags: trimmedNullable,
}).passthrough()

/** قالب تکلیف */
export const templateCreateSchema = z.object({
  name: trimmed.pipe(z.string().min(1, 'نام قالب را بنویس')),
  items: z.array(z.string().min(1)).min(1, 'حداقل یک مورد به قالب اضافه کن'),
}).passthrough()

/** جزوه — content اجباری، level/tags اختیاری */
export const handoutCreateSchema = z.object({
  title: trimmed.pipe(z.string().min(1, 'عنوان جزوه را بنویس')),
  content: trimmed.pipe(z.string().min(1, 'متن جزوه را بنویس')),
  level: trimmedNullable,
  tags: trimmedNullable,
}).passthrough()
