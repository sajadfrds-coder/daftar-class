import { z } from 'zod'

// مرحلهٔ ۳۰ ممیزی — فرم‌های فارسی رقم فارسی می‌فرستند؛ zod's coerce آن را
// NaN می‌کند. این پیش‌پردازش ارقام فارسی/عربی را ASCII می‌کند (۷۸۰-۰۶۶۰ و ۶۶۰-۰۶۶۹).
const faDigits = (x: string): string =>
  x.replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)))

/** تبدیل کامل به number — ارقام فارسی/عربی، رشتهٔ عددی، عدد؛ بقیه دست‌نخورده */
const toFaNumber = (x: unknown): unknown => {
  if (typeof x === 'string') {
    const t = faDigits(x).trim()
    if (t !== '' && !isNaN(Number(t))) return Number(t)
  }
  return x
}
/** عدد با ارقام فارسی/عربی هم قبول می‌شود — قیدها همه داخل pipe ساخته می‌شوند */
const faNum = (opts: { int?: boolean; gt?: number; gte?: number; lte?: number; finite?: boolean; msgs?: [string, string, string, string] } = {}) => {
  const [msgNum, msgGt, msgGte, msgLte] = opts.msgs ?? ['مبلغ/عدد باید معتبر باشد', 'مقدار باید بزرگ‌تر از حد باشد', 'مقدار باید بزرگ‌تر/مساوی حد باشد', 'مقدار بیش از سقف است']
  let n = z.number(msgNum)
  if (opts.int) n = n.int()
  if (opts.finite) n = n.finite()
  if (opts.gt !== undefined) n = n.gt(opts.gt, msgGt)
  if (opts.gte !== undefined) n = n.gte(opts.gte, msgGte)
  if (opts.lte !== undefined) n = n.lte(opts.lte, msgLte)
  return z.preprocess(toFaNumber, n)
}

/**
 * مرحلهٔ ۳۰ ممیزی — اعتبارسنجی بدنهٔ APIهای نوشتن با zod.
 * قبلاً هر مسیر رشته‌سازی دستی String(body.x || '') می‌کرد؛ نوع غلط (آرایه/شیء/
 * عدد منفی) بی‌سر و صدا وارد DB می‌شد و بعداً در جاهای دیگر می‌شکست.
 * این‌جا طرح واحد: هر مسیر از schemas مشترک + helper parseBody استفاده می‌کند.
 *  • پیام خطا فارسی و کاربرپسند — متن خام zod به کاربر نمی‌ریزد
 *  • type coercion خودکار zod (tarihها، اعداد) — فرم HTML رشته می‌فرستد
 */

export const HttpError400 = (msg: string) => new Error(msg)

// ————— شاگرد —————
export const studentWriteSchema = z.object({
  name: z.string().trim().min(1, 'نام شاگرد را وارد کن').max(120, 'نام بیش از حد بلند است'),
  email: z.union([z.string().trim().email('ایمیل والد نامعتبر است').max(190), z.literal(''), z.null()]).optional(),
  level: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(4000).optional(),
  birthYear: faNum({ int: true, gte: 1300, lte: 1420, msgs: ['سال تولد باید عدد باشد', 'سال باید بزرگ‌تر باشد', 'سال باید بزرگ‌تر باشد', 'سال تولد نامعتبر است'] }).nullish(),
  monthlyGoalMinutes: faNum({ int: true, gt: 0, lte: 40_000, msgs: ['دقائق هدف باید عدد باشد', 'دقائق هدف باید مثبت باشد', 'دقائق هدف باید مثبت باشد', 'دقائق هدف بیش از سقف است'] }).nullish(),
  parentEmail: z.union([z.string().trim().email('ایمیل والد نامعتبر است').max(190), z.literal(''), z.null()]).optional(),
  familyKey: z.string().trim().max(60).nullish(),
  goal: z.string().trim().max(500).nullish(),
  materials: z.string().trim().max(1000).nullish(),
  birthday: z.string().trim().max(10).nullish(),
}).partial().passthrough()

// ————— تکلیف —————
export const taskWriteSchema = z.object({
  studentId: z.string().min(1).optional(),
  studentIds: z.array(z.string().min(1)).optional(),
  title: z.string().trim().min(1, 'عنوان تکلیف را بنویس').max(300),
  description: z.string().max(4000).nullish(),
  dueAt: z.coerce.date().nullish(),
  minutes: faNum({ int: true, gt: 0, lte: 24 * 60, msgs: ['مدت باید عدد باشد', 'مدت باید مثبت باشد', 'مدت باید مثبت باشد', 'مدت بیش از سقف است'] }).nullish(),
}).partial().passthrough()

// ————— جلسه —————
export const sessionWriteSchema = z.object({
  studentId: z.string().min(1, 'شاگرد را انتخاب کن'),
  date: z.coerce.date('تاریخ معتبر نیست'),
  durationMin: faNum({ int: true, gte: 5, lte: 600, msgs: ['مدت کلاس باید عدد باشد', 'مدت کلاس معتبر نیست', 'مدت کلاس معتبر نیست', 'مدت کلاس معتبر نیست'] }),
  topics: z.string().trim().max(500, 'موارد تدریس بیش از حد بلند است').nullish(),
  homework: z.string().trim().max(2000).nullish(),
  attendance: z.enum(['present', 'absent', 'late']).nullish(),
}).passthrough()

// ————— مالی (پرداخت) —————
export const financeWriteSchema = z.object({
  studentId: z.string().min(1, 'شاگرد را انتخاب کن'),
  amount: faNum({ finite: true, gt: 0, lte: 1_000_000_000, msgs: ['مبلغ باید عدد باشد', 'مبلغ باید مثبت باشد', 'مبلغ باید مثبت باشد', 'مبلغ بیش از سقف است'] }),
  kind: z.enum(['session', 'package', 'other']),
  method: z.enum(['cash', 'card', 'transfer', 'gateway']).nullish(),
  paidAt: z.coerce.date(),
  note: z.string().trim().max(500).nullish(),
  packageId: z.string().nullish(),
}).passthrough()

// ————— مالی: ثبت پرداخت مسیر finance (kind/وضعیت خاص همین route) —————
export const financePaymentSchema = z.object({
  studentId: z.string().min(1, 'شاگرد را انتخاب کن'),
  amount: faNum({ finite: true, gt: 0, lte: 1_000_000_000, msgs: ['مبلغ باید عدد باشد', 'مبلغ باید مثبت باشد', 'مبلغ باید مثبت باشد', 'مبلغ بیش از سقف است'] }),
  kind: z.enum(['installment', 'other', 'tuition']).nullish(),
  method: z.string().trim().max(30).nullish(),
  status: z.enum(['pending', 'approved']).nullish(),
  note: z.string().trim().max(300, 'یادداشت بیش از حد بلند است').nullish(),
  dueAt: z.union([z.coerce.date(), z.literal(''), z.null()]).nullish(),
}).passthrough()

/** پارس با خطای ۴۰۰ فارسی — null یعنی بدنه سالم است و دادهٔ پاک‌شده برمی‌گردد */
export function parseBody<T>(schema: z.ZodType<T>, raw: unknown): { ok: true; value: T } | { ok: false; error: string } {
  const r = schema.safeParse(raw ?? {})
  if (r.success) return { ok: true, value: r.data }
  const first = r.error.issues[0]
  const field = String(first?.path?.[0] ?? '')
  const msg = first?.message || 'دادهٔ ارسالی نامعتبر است'
  return { ok: false, error: field ? `${msg} («${field}»)` : msg }
}
