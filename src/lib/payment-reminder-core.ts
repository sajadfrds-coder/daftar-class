/**
 * دور ۸۳ — یادآورِ پرداختِ پیش از سررسید (بندِ ۸۳ نقشهٔ راه — فاز ۹)
 *
 * هستهٔ خالصِ تصمیم — بدونِ db/شبکه/تلگرام. ورودی: ردیف‌های پرداختِ
 * زمان‌بندی‌شده (status:'pending' + dueAt) که کوئریِ فرستنده از قبل
 * فیلتر کرده (archived/silencio هم آن‌جاست)؛ خروجی: تصمیم‌های ارسال.
 *
 * یادآوریِ هر مرحله فقط یک‌بار — تشدیدِ یک‌طرفه: soon < today < overdue:
 *  - 'soon'    — دقیقاً ۳ روزِ تقویمیِ تهران مانده به سررسید
 *  - 'today'   — سررسیدِ امروزِ تهران
 *  - 'overdue' — ۱ تا ۷ روزِ تهران از سررسید گذشته و هنوز pending
 * mapِ مراحلِ فرستاده‌شده نزدِ فرستنده در settings می‌ماند — بدونِ هیچ
 * ستونِ تازه (درسِ بایت‌پایداریِ db.ts؛ مالکیتِ روزانه با claimِ اتمیکِ روز).
 *
 * شستِ HTML: «studentName» باید در مرزِ فرستنده escape شده باشد؛ هسته هیچ
 * نامی را دوباره escape نمی‌کند و متنِ شاگرد عمداً بدونِ نام است (خودش است —
 * هم‌سایه با لحنِ یادآورِ بدهی)؛ نام فقط در متنِ والد و خطِ استاد می‌آید.
 */
import { faDigits, formatJalali } from './jalali'
import { tehranDayKey } from './tz'

export type DueStage = 'soon' | 'today' | 'overdue'

/** ردیفِ ورودیِ خالص — studentName از قبل escape شده در مرزِ فرستنده */
export type PaymentDueRow = {
  id: string
  amount: number
  dueAt: Date
  studentName: string
  studentChatId: string | null
  parentChatId: string | null
}

export type DueReminder = {
  paymentId: string
  stage: DueStage
  studentChatId: string | null
  parentChatId: string | null
  studentText: string
  parentText: string
  /** فقط برای overdue — خلاصهٔ یک‌خطی برای استاد */
  teacherLine: string | null
}

const STAGE_RANK: Record<DueStage, number> = { soon: 0, today: 1, overdue: 2 }
const SOON_OFFSET_DAYS = 3
const OVERDUE_MAX_DAYS = 7

/** اختلافِ تقویمیِ روزِ تهرانِ سررسید نسبت به امروزِ تهران (مثبت = در آینده) */
export function dueOffsetDays(dueAt: Date, now: Date): number {
  const utcDay = (key: string) => {
    const [y, m, d] = key.split('-').map(Number)
    return Date.UTC(y, m - 1, d) / 86_400_000
  }
  return utcDay(tehranDayKey(dueAt)) - utcDay(tehranDayKey(now))
}

const fmtToman = (n: number) => faDigits(Math.round(n).toLocaleString('en-US'))

/**
 * انتخابِ یادآورها — rows از قبل pending+dueAt دار هستند (فرستنده فیلتر کرده).
 * `sent` = mapِ «شناسهٔ پرداخت → آخرین مرحلهٔ فرستاده‌شده» از settings.
 */
export function pickPaymentDueReminders(
  rows: PaymentDueRow[],
  now: Date,
  sent: Record<string, DueStage>,
): DueReminder[] {
  const out: DueReminder[] = []
  for (const row of rows) {
    const offset = dueOffsetDays(row.dueAt, now)
    let stage: DueStage | null = null
    if (offset === SOON_OFFSET_DAYS) stage = 'soon'
    else if (offset === 0) stage = 'today'
    else if (offset <= -1 && offset >= -OVERDUE_MAX_DAYS) stage = 'overdue'
    if (!stage) continue
    const prev = sent[row.id]
    if (prev && STAGE_RANK[prev] >= STAGE_RANK[stage]) continue
    out.push(buildReminder(row, stage))
  }
  return out
}

function buildReminder(row: PaymentDueRow, stage: DueStage): DueReminder {
  const amount = fmtToman(row.amount)
  const due = formatJalali(row.dueAt)
  const name = row.studentName
  let studentText: string
  let parentText: string
  let teacherLine: string | null = null
  if (stage === 'soon') {
    studentText = `⏳ یادآوری دوستانه: پرداختِ شهریه به مبلغِ <b>${amount} تومان</b> تا <b>${due}</b> سررسید می‌شود.\nپرداخت که کردی از «💳 مالی» یا پنل شخصی‌ات اعلام کن تا سریع تایید شود. سپاس! 🌻`
    parentText = `⏳ سررسیدِ پرداختِ ${name} به مبلغِ <b>${amount} تومان</b> تا <b>${due}</b> است.`
  } else if (stage === 'today') {
    studentText = `📅 امروز سررسیدِ پرداختِ شهریه به مبلغِ <b>${amount} تومان</b> است.\nپرداخت که کردی از «💳 مالی» یا پنل شخصی‌ات اعلام کن تا سریع تایید شود. سپاس! 🌻`
    parentText = `📅 امروز سررسیدِ پرداختِ ${name} به مبلغِ <b>${amount} تومان</b> است.`
  } else {
    studentText = `🔔 پرداختِ شهریه به مبلغِ <b>${amount} تومان</b> که تا <b>${due}</b> بود هنوز ثبت نشده است.\nاگر پرداخت کرده‌ای، از «💳 مالی» اعلام کن تا تأیید شود. سپاس! 🌻`
    parentText = `🔔 پرداختِ ${name} به مبلغِ <b>${amount} تومان</b> (سررسیدِ ${due}) هنوز ثبت نشده است.`
    teacherLine = `• ${name} — ${amount} تومان — سررسیدِ ${due} گذشته و هنوز «در انتظار» است.`
  }
  return {
    paymentId: row.id,
    stage,
    studentChatId: row.studentChatId,
    parentChatId: row.parentChatId,
    studentText,
    parentText,
    teacherLine,
  }
}
