'use client'

/**
 * دور ۳۲ (مرحلهٔ ۲۳ ممیزی) — تأیید عملیات مخرب در UI.
 *
 * ~۲۰ دکمهٔ حذف در ۵ نما (مالی/آزمون/آکادمی/منابع/تکالیف) بدون هیچ تأییدی
 * اجرا می‌شدند: حذف پرداخت (پول!)، حذف پکیج، حذف استاد و ارتقای نقش —
 * همه با یک کلیکِ اشتباهیِ قابل‌بازگشت‌نبودن. این هوک الگوی واحد می‌دهد:
 *
 *   const confirmAct = useConfirmAction()
 *   onClick={() => confirmAct({ title: 'حذف پرداخت', body: '...', onOk: () => act(...) })}
 *
 * ساده و بدون دیالوگ اضافی: window.confirm سرور-رندر-safe است (فقط در
 * handler کلیک اجرا می‌شود)، فارسی، و پیام دقیقِ هر عملیات را می‌گیرد.
 * اگر روزی UI گفت‌وگویی خواستیم، فقط همین فایل عوض می‌شود.
 */

export interface ConfirmOptions {
  /** عنوان عملیات — مثلاً «حذف پرداخت» */
  title: string
  /** شرحِ چه چیزی از دست می‌رود — هرچه دقیق‌تر بهتر */
  body?: string
  /** نتیجهٔ onOk نادیده گرفته می‌شود — act() های محلی boolean برمی‌گردانند */
  onOk: () => unknown
}

/** پیش‌فرض‌های فارسی برای عملیات‌های رایج — تا متن هر دکمه یکدست باشد */
export const CONFIRM_TEXTS = {
  deletePayment: {
    title: 'حذف پرداخت',
    body: 'این پرداخت برای همیشه حذف می‌شود و ماندهٔ حساب شاگرد تغییر می‌کند. مطمئنی؟',
  },
  deletePackage: {
    title: 'حذف پکیج',
    body: 'پکیج و پوششِ جلساتش حذف می‌شود — جلساتِ زیر پوشش دوباره ساعتی صورت‌حساب می‌شوند. مطمئنی؟',
  },
  deleteExpense: {
    title: 'حذف هزینه',
    body: 'این ردیف هزینه برای همیشه حذف می‌شود. مطمئنی؟',
  },
  deleteTask: {
    title: 'حذف تکلیف',
    body: 'تکلیف با تاریخچهٔ تحویل و آیتم‌هایش حذف می‌شود. مطمئنی؟',
  },
  deleteExam: {
    title: 'حذف آزمون',
    body: 'آزمون با نمرات ثبت‌شده‌اش حذف می‌شود. مطمئنی؟',
  },
  deleteQuestion: {
    title: 'حذف سؤال',
    body: 'این سؤال برای همیشه حذف می‌شود. مطمئنی؟',
  },
  deleteGrade: {
    title: 'حذف نمره',
    body: 'این نمره از کارنامه حذف می‌شود. مطمئنی؟',
  },
  removeTeacher: {
    title: 'حذف استاد',
    body: 'استاد از آکادمی حذف می‌شود (شاگردهایش منتقل نمی‌شوند). مطمئنی؟',
  },
  setRoleOwner: {
    title: 'ارتقا به مالک',
    body: 'این استاد مالک کامل می‌شود — دسترسی به همه‌چیز حتی حذف شما. مطمئنی؟',
  },
  deleteGroup: {
    title: 'حذف گروه',
    body: 'گروه حذف می‌شود (شاگردها می‌مانند). مطمئنی؟',
  },
  deleteResource: {
    title: 'حذف منبع',
    body: 'منبع و فایلش حذف می‌شود. مطمئنی؟',
  },
} as const

export function useConfirmAction() {
  return (opts: ConfirmOptions) => {
    const message = opts.body ? `${opts.title}\n\n${opts.body}` : opts.title
    if (typeof window !== 'undefined' && !window.confirm(message)) return
    void opts.onOk()
  }
}
