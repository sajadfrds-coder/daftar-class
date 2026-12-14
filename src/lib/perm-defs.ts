/**
 * تعریف دسترسی‌ها و ابزارهای خالص — بدون وابستگی به دیتابیس.
 * این ماژول در ربات، وب و کلاینت (مرورگر) مشترک است.
 */

export type PermMap = Record<string, boolean>

export interface PermDef {
  key: string
  label: string
  desc: string
}

/** دسترسی‌های قابل‌تنظیم برای هر شاگرد */
export const STUDENT_PERM_DEFS: PermDef[] = [
  { key: 'tasks', label: '📚 تکالیف', desc: 'فهرست تکالیف، چک‌لیست، تایمر و تحویل از ربات و پنل' },
  { key: 'clase', label: '📅 کلاس‌ها', desc: 'جلسهٔ بعدی، تقویم و تایید وقت کلاس' },
  { key: 'diario', label: '📝 متن روزانه', desc: 'تمرین نوشتار روزانه با فیدبک هوشمند — تنها بخش AI شاگرد' },
  { key: 'tarjetas', label: '🃏 فلش‌کارت', desc: 'مرور لغات لایتنر داخل ربات' },
  { key: 'examen', label: '🧪 آزمون‌ها', desc: 'آزمون‌های باز از ربات و پنل' },
  { key: 'biblioteca', label: '📚 کتابخانه', desc: 'منابع مشترک: صوت، PDF، ویدئو' },
  { key: 'finanzas', label: '💳 مالی', desc: 'شهریه، بدهی، ثبت پرداخت و پکیج‌ها' },
  { key: 'progreso', label: '📊 پیشرفت', desc: 'آمار، نمودارها، حضور جلسات و XP' },
  { key: 'notas', label: '🗒 یادداشت‌ها', desc: 'نکته‌های شخصی شاگرد در ربات' },
  { key: 'drive', label: '📁 گوگل درایو', desc: 'ثبت جیمیل و ساخت خودکار تکالیف در درایو' },
]

/** دسترسی‌های قابل‌تنظیم برای هر استاد همکار (مالک) */
export const TEACHER_PERM_DEFS: PermDef[] = [
  { key: 'students', label: '👥 شاگردها', desc: 'دیدن و مدیریت شاگردها' },
  { key: 'sessions', label: '🗓 جلسات', desc: 'ثبت و مدیریت جلسات کلاس' },
  { key: 'tasks', label: '📋 تکالیف', desc: 'تعریف و بررسی تکالیف' },
  { key: 'finance', label: '💰 مالی', desc: 'پرداخت‌ها، بدهی، پکیج و هزینه‌ها' },
  { key: 'exams', label: '🧪 آزمون‌ها', desc: 'بانک سؤال و آزمون‌ها' },
  { key: 'ai', label: '🤖 دستیار AI', desc: 'کارهای هوشمند و کلیدهای پشتیبان' },
  { key: 'resources', label: '📚 کتابخانه', desc: 'منابع مشترک و جزوات' },
  { key: 'reports', label: '📊 گزارش‌ها', desc: 'تحلیل‌ها، نمودارها و خروجی‌ها' },
  { key: 'broadcast', label: '📣 ارسال گروهی', desc: 'پیام به همهٔ شاگردها از ربات/پنل' },
  { key: 'settings', label: '⚙️ تنظیمات', desc: 'تنظیمات ربات، ایمیل، درایو و ظاهر' },
  { key: 'org', label: '🏛 آموزشگاه', desc: 'مدیریت اساتید و دسترسی‌ها (فقط مالک)' },
]

/** خواندن JSON دسترسی‌ها — هر چیزی که نبود «فعال» است.
 *  دور ۲۱ — fail-closed: JSON خراب دیگر «همه فعال» نمی‌سازد؛ همه غیرفعال
 *  می‌شود تا دادهٔ خراب دسترسی را افزایش ندهد (مالک می‌تواند دوباره ذخیره کند). */
export function parsePerms(raw: string | null | undefined, defs: PermDef[]): PermMap {
  const out: PermMap = {}
  for (const d of defs) out[d.key] = true
  if (!raw) return out
  try {
    const j = JSON.parse(raw) as Record<string, unknown>
    for (const d of defs) out[d.key] = j[d.key] === undefined ? true : Boolean(j[d.key])
  } catch {
    console.warn('[perm] JSON دسترسی‌ها خراب است — fail-closed (همه غیرفعال)')
    for (const d of defs) out[d.key] = false
  }
  return out
}

export function serializePerms(perms: PermMap): string {
  return JSON.stringify(perms)
}

/** فهرست کامل برای ارسال به UI */
export function permList(defs: PermDef[], perms: PermMap) {
  return defs.map((d) => ({ ...d, value: perms[d.key] !== false }))
}
