import { db } from '@/lib/db'
import { studentNotifOn } from '@/lib/notif-prefs'
import { kickSync } from '@/lib/sync'

/**
 * ————————————————————————————————————————————————
 *  نظرسنجی ثبت‌نام دوره (دور ۴۱)
 * ————————————————————————————————————————————————
 *  با ثبت‌نام شاگرد در هر دوره (گروه) یا خرید پکیج جدید، خودکار یک
 *  نظرسنجی کوتاه (نظر سنجی) برایش فرستاده می‌شود:
 *    • شاگرد از ربات امتیاز ۱ تا ۵ + نظر اختیاری می‌دهد
 *    • استاد اعلان پاسخ را می‌گیرد و گزارش کلی/جزئی دارد
 *  ماتریس اعلان شاگرد (کلید surveys) رعایت می‌شود؛ اگر خاموش بود،
 *  رکورد ساخته می‌شود و کارت نمی‌رود (پاسخ از پنل وب هم ممکن است).
 */

export interface SendCourseSurveyResult {
  ok: boolean
  surveyId?: string
  reason?: string
}

/**
 * ساخت و ارسال نظرسنجی ثبت‌نام — ایده‌مپوتنت (هر ثبت‌نام یک‌بار).
 * فراخوان‌ها fire-and-forget صدا می‌زنند (void) تا مسیر اصلی ثبت‌نام نخراب شود.
 */
export async function sendCourseSurvey(
  studentId: string,
  // اپدیت فوق‌سنگین — 'package-end': نظرسنجیِ پایان دوره هنگام اتمام بسته
  context: 'group' | 'package' | 'package-end',
  refId: string,
  refTitle: string
): Promise<SendCourseSurveyResult> {
  try {
    const student = await db.student.findUnique({
      where: { id: studentId },
      select: { id: true, name: true, telegramChatId: true, archived: true, notifPrefs: true },
    })
    if (!student || student.archived) return { ok: false, reason: 'student-not-found' }

    // یکتا بودن هر ثبت‌نام — تکراری نخرابیم (upsert برای idempotency)
    const existing = await db.courseSurvey.findFirst({
      where: { studentId, refId },
      select: { id: true, answeredAt: true },
    })
    if (existing) {
      // اگر قبلاً پاسخ داده یا کارت تازه تازه رفته، دوباره نفرست
      return { ok: true, surveyId: existing.id, reason: 'already-sent' }
    }
    const survey = await db.courseSurvey.create({
      data: { studentId, context, refId, refTitle: refTitle.slice(0, 120) },
    })

    // شاگرد تلگرام ندارد یا اعلان نظرسنجی را خاموش کرده — رکورد می‌ماند، کارت نمی‌رود
    if (!student.telegramChatId) return { ok: true, surveyId: survey.id, reason: 'no-telegram' }
    if (!studentNotifOn(student, 'surveys')) {
      return { ok: true, surveyId: survey.id, reason: 'notif-off' }
    }

    // کارت نظرسنجی (ارسال واقعی در telegram.ts — چون keyboard لازم دارد)
    const { sendCourseSurveyCard } = await import('@/lib/telegram')
    const sent = await sendCourseSurveyCard(survey.id, student.name, student.telegramChatId, refTitle)
    if (!sent.ok) return { ok: false, surveyId: survey.id, reason: sent.reason }
    return { ok: true, surveyId: survey.id }
  } catch (e) {
    console.warn('[course-survey] send failed:', (e as Error).message?.slice(0, 80))
    return { ok: false, reason: 'error' }
  }
}

/** ثبت امتیاز نظرسنجی ثبت‌نام — از دکمه‌های ربات */
export async function saveCourseSurveyRating(surveyId: string, rating: number): Promise<boolean> {
  const r = await db.courseSurvey.update({
    where: { id: surveyId },
    data: { rating: Math.min(5, Math.max(1, Math.round(rating))), answeredAt: new Date() },
  }).catch(() => null)
  // دور ۴۱ — پاسخِ نظرسنجی تغییرِ وضعیت است نه ردیف جدید؛ بدون سینکِ فوری
  // (و بدون CourseSurvey در FP_TABLES که همین دور اضافه شد) گزارش استاد روی
  // نمونهٔ پنل تا یک تغییر نامرتبط بعدی «در انتظار» می‌ماند.
  if (r) void kickSync()
  return Boolean(r)
}

/** ثبت نظر متنی نظرسنجی ثبت‌نام */
export async function saveCourseSurveyComment(surveyId: string, comment: string): Promise<boolean> {
  const r = await db.courseSurvey.update({
    where: { id: surveyId },
    data: { comment: comment.slice(0, 500), answeredAt: new Date() },
  }).catch(() => null)
  // دور ۴۱ — همان سینکِ فوریِ پاسخ نظرسنجی (توضیح بالا)
  if (r) void kickSync()
  return Boolean(r)
}

/** گزارش نظرسنجی‌های ثبت‌نام برای استاد — آمار + فهرست تازه‌ها */
export async function courseSurveyReport(): Promise<{
  stats: { total: number; answered: number; pending: number; avgRating: number | null }
  items: {
    id: string
    studentName: string
    context: string
    refTitle: string | null
    rating: number | null
    comment: string | null
    createdAt: Date
    answeredAt: Date | null
  }[]
}> {
  const [total, answered, pending, rateRows, items] = await Promise.all([
    db.courseSurvey.count(),
    db.courseSurvey.count({ where: { rating: { not: null } } }),
    db.courseSurvey.count({ where: { rating: null } }),
    db.courseSurvey.findMany({ where: { rating: { not: null } }, select: { rating: true } }),
    db.courseSurvey.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { student: { select: { name: true, archived: true } } },
    }),
  ])
  const avgRating = rateRows.length
    ? Math.round((rateRows.reduce((s, r) => s + (r.rating || 0), 0) / rateRows.length) * 10) / 10
    : null
  return {
    stats: { total, answered, pending, avgRating },
    items: items.map((x) => ({
      id: x.id,
      studentName: x.student?.name || 'ناشناس',
      context: x.context,
      refTitle: x.refTitle,
      rating: x.rating,
      comment: x.comment,
      createdAt: x.createdAt,
      answeredAt: x.answeredAt,
    })),
  }
}
