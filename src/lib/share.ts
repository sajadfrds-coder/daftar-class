/**
 * اشتراک‌گذاری لینک شاگرد در واتساپ و تلگرام.
 *
 * چرا: استاد معمولاً لینک را کپی می‌کند، واتساپ را باز می‌کند، می‌چسباند و توضیح
 * می‌نویسد. این ابزار یک پیام آمادهٔ فارسی (عنوان تکلیف + مهلت + لینک) می‌سازد
 * و مستقیم پنجرهٔ انتخاب چت واتساپ/تلگرام را باز می‌کند.
 */

/** پیام فارسی آماده برای اشتراک لینک تکلیف */
export function buildTaskShareMessage(opts: {
  studentName: string
  taskTitle: string
  dueDate: string | null
  link: string
  teacherName?: string
}): string {
  const parts: string[] = []
  parts.push(`سلام ${opts.studentName} عزیز 🌻`)
  parts.push(`تکلیف «${opts.taskTitle}» برایت آماده شد.`)
  if (opts.dueDate) parts.push(`⏰ مهلت انجام: ${opts.dueDate}`)
  parts.push('')
  parts.push('از این لینک وارد شو، موارد را تیک بزن و لینک درایوت را تحویل بده:')
  parts.push(opts.link)
  if (opts.teacherName) parts.push(`\n— ${opts.teacherName}`)
  return parts.join('\n')
}

/** پیام کوتاه برای لینک عمومی صفحهٔ شاگرد */
export function buildStudentShareMessage(studentName: string, link: string): string {
  return `سلام ${studentName} عزیز 🌻\nاین لینک شخصی صفحهٔ تکالیف کلاس اسپانیایی‌ات است — ذخیره‌اش کن:\n${link}`
}

/** لینک اشتراک واتساپ (انتخاب چت توسط کاربر) */
export function whatsappShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`
}

/** لینک اشتراک تلگرام */
export function telegramShareUrl(message: string, url: string): string {
  return `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(message)}`
}

/** باز کردن پنجرهٔ اشتراک در تب جدید */
export function openShareWindow(url: string): void {
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer,width=680,height=640')
  }
}
