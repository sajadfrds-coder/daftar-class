import { db } from './db'
import { getSetting, setSetting } from './settings'
import { notifyTeacher } from './telegram-shared'
import { tehranParts, tehranMidnight, tehranDayKey } from './tz'
import { faDigits, formatJalaliWithWeekday } from './jalali'
import { driveOutboxStats } from './drive-outbox'
import { listGradingQueue } from './grading-queue'
import { escapeTelegramHtml } from './telegram-core'

/**
 * ————————————————————————————————————————————————
 *  دور ۸۳ — اپگرید فوق‌سنگین: گزارشِ روزانهٔ استاد در تلگرام
 * ————————————————————————————————————————————————
 *
 *  استاد دیگر لازم نیست هر شب پنل را باز کند تا بداند چه گذشت: هر روز ساعتِ
 *  قابلِ تنظیم (پیش‌فرض ۲۱:۰۰ دیوارِ تهران) یک خلاصهٔ یک‌پیامی می‌رسد:
 *  تحویل‌های امروز، صفٔ بازبینی (کل/کهنه)، برگشتی‌های در انتظارِ اصلاحِ شاگرد
 *  و سلامتِ آینهٔ درایو (معلق/مرده).
 *
 *  تنظیم‌ها (جدول Setting — بدون تغییرِ اسکیما):
 *   • teacherDigest      — کلیدِ روشن/خاموش (پیش‌فرض روشن؛ فقط false خاموش می‌کند)
 *   • digestHourTehran   — ساعتِ ارسال ۰..۲۳ (پیش‌فرض ۲۱)
 *   • digestLastTehranDay — ضد-تکرار: کلیدِ روزِ تهرانِ آخرین ارسال (CAS)
 *
 *  زمان‌بندِ ۳۰دقیقه‌ایِ سرور این را در runMaintenance صدا می‌زند؛ اگر ارسال
 *  شکست، کلیدِ روز ثبت نمی‌شود و تیکِ بعدی دوباره تلاش می‌کند.
 */

export interface DigestCounts {
  /** تحویل‌های ثبت‌شده از نیمه‌شبِ تهران تا حالا */
  submissionsToday: number
  /** صفٔ بازبینی — کلِ منتظرِ بررسی */
  pendingGrading: number
  /** صفٔ بازبینی — کهنه‌ها (≥۲۴ ساعت منتظر) */
  staleGrading: number
  /** برگشت‌خورده‌هایی که شاگرد هنوز نسخهٔ اصلاح را نفرستاده */
  returnedPending: number
  /** آینهٔ درایو — کارهای معلق */
  drivePending: number
  /** آینهٔ درایو — کارهای مرده */
  driveDead: number
}

/** متنِ خالصِ گزارش — قابل تست بدون DB */
export function buildDigestHtml(c: DigestCounts, now: Date = new Date()): string {
  const lines = [
    `📊 <b>گزارشِ شبانهٔ دفتر کلاس</b> — ${escapeTelegramHtml(formatJalaliWithWeekday(now))}`,
    '',
    `📥 تحویل‌های امروز: <b>${faDigits(c.submissionsToday)}</b>`,
    `🕓 در انتظارِ بررسی: <b>${faDigits(c.pendingGrading)}</b>${c.staleGrading > 0 ? ` (کهنه: ${faDigits(c.staleGrading)})` : ''}`,
    `🔁 برگشت‌خورده در انتظارِ اصلاحِ شاگرد: <b>${faDigits(c.returnedPending)}</b>`,
    `☁️ آینهٔ درایو: ${faDigits(c.drivePending)} معلق · ${faDigits(c.driveDead)} مرده`,
  ]
  if (c.driveDead > 0) lines.push('⚠️ مرده‌ها را از پنل، تب «درایو» با «تلاش مجدد» زنده کن.')
  if (c.pendingGrading === 0 && c.driveDead === 0 && c.drivePending === 0) {
    lines.push('', '✨ همه‌چیزِ امروز تمیز بود — چیزی معطلِ تو نیست.')
  }
  return lines.join('\n')
}

/** ساعتِ پیکربندی‌شدهٔ گزارش — خالص (پیش‌فرض ۲۱) */
export function digestHourOf(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10)
  if (Number.isInteger(n) && n >= 0 && n <= 23) return n
  return 21
}

/**
 * تیکِ گزارشِ روزانه — از runMaintenance (هر ۳۰ دقیقه) صدا زده می‌شود.
 * true = امروز ارسال شد (یا همین تیک ثبت شد). هرگز throw نمی‌کند.
 */
export async function maybeRunTeacherDigest(now: Date = new Date()): Promise<boolean> {
  try {
    const enabled = await getSetting<boolean | undefined>('teacherDigest')
    if (enabled === false) return false

    const hour = digestHourOf(await getSetting<number | undefined>('digestHourTehran'))
    const p = tehranParts(now)
    if (p.h !== hour) return false // فقط در ساعتِ مقصد (تیکِ ۳۰دقیقه‌ای دو بار می‌گذرد؛ CAS زیر تکرار را می‌بندد)

    const dayKey = tehranDayKey(now)
    const last = await getSetting<string | null>('digestLastTehranDay')
    if (last === dayKey) return false // امروز قبلاً رفت

    const midnight = tehranMidnight(now)
    const [submissionsToday, queue, returnedPending, drive] = await Promise.all([
      db.submission.count({ where: { submittedAt: { gte: midnight } } }),
      listGradingQueue(now),
      db.submission.count({ where: { returnedAt: { not: null }, task: { status: 'pending' } } }),
      driveOutboxStats(),
    ])

    const html = buildDigestHtml(
      {
        submissionsToday,
        pendingGrading: queue.stats.total,
        staleGrading: queue.stats.staleCount,
        returnedPending,
        drivePending: drive.pending,
        driveDead: drive.dead,
      },
      now
    )
    const sent = await notifyTeacher(html)
    if (!sent) return false // ارسال نشد — کلیدِ روز ثبت نشود تا تیکِ بعدی دوباره تلاش کند

    await setSetting('digestLastTehranDay', dayKey)
    return true
  } catch {
    return false // گزارش هرگز زمان‌بند را نمی‌شکند
  }
}
