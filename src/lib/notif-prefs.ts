import { db } from '@/lib/db'
import { getSetting, setSetting } from '@/lib/settings'

/**
 * ————————————————————————————————————————————————
 *  نسخهٔ ۳۲ — ماتریس اعلان‌های انتخابی
 *
 *  استاد مشخص می‌کند برای کدام «رویدادها» اعلان بگیرد (تنظیم TelegramSettings
 *  در DB) و هر شاگرد هم مستقل تعیین می‌کند برای کدام «فعالیت‌ها» اعلان
 *  بگیرد (Student.notifPrefs — JSON).
 *  قاعده: کلیدِ غایب = روشن (سازگار با perm-defs و پیش‌فرض‌های مهربان).
 * ————————————————————————————————————————————————
 */

export type TeacherNotifKey =
  | 'submissions' // تحویل تکلیف شاگرد
  | 'checks' // نمره/بازخورد (به شاگرد) — قطع‌کردن کامل
  | 'surveys' // پاسخ نظرسنجی جلسه
  | 'tickets' // تیکت جدید شاگرد
  | 'sessionConfirm' // تایید/رد/پیشنهاد وقت کلاس
  | 'extensions' // درخواست تمدید تکلیف
  | 'dailyTexts' // متن روزانهٔ جدید
  | 'studentMsg' // پیام آزاد شاگرد
  | 'parentMsg' // پیام والد
  | 'absence' // اعلام غیبت
  | 'payments' // ثبت پرداخت
  | 'birthday' // تولد شاگرد
  | 'errors' // خطا/سلامت سیستم و کوری ربات

export type StudentNotifKey =
  | 'classReminders' // یادآوری وقت کلاس
  | 'classConfirm' // کارت تایید وقت کلاس
  | 'taskReminders' // یادآوری تکلیف
  | 'taskChecks' // نمره/بازخورد تکلیف
  | 'exams' // کارت آزمون جدید + نتیجهٔ آزمون (اپدیت فوق‌سنگین)
  | 'sessionSummary' // خلاصهٔ خودکار جلسهٔ برگزارشده (اپدیت فوق‌سنگین)
  | 'driveAlerts' // انقضا/قطع اتصال گوگل درایو (اپدیت فوق‌سنگین)
  | 'surveys' // نظرسنجی جلسه
  | 'diarioNudge' // یادآور متن روزانه
  | 'streakGuard' // محافظ زنجیره
  | 'birthday' // تبریک تولد
  | 'weeklyReport' // گزارش هفتگی
  | 'tickets' // پاسخ تیکت

export const TEACHER_NOTIF_DEFS: { key: TeacherNotifKey; label: string; desc: string }[] = [
  { key: 'submissions', label: '📥 تحویل تکلیف', desc: 'هر شاگردی که تکلیفش را تحویل دهد' },
  { key: 'surveys', label: '⭐ پاسخ نظرسنجی', desc: 'نمره و نظر شاگرد دربارهٔ کلاس' },
  { key: 'tickets', label: '🎫 تیکت جدید', desc: 'ثبت تیکت جدید توسط شاگرد' },
  { key: 'sessionConfirm', label: '📅 پاسخ وقت کلاس', desc: 'تایید/رد/پیشنهاد زمان دیگر' },
  { key: 'extensions', label: '⏳ درخواست تمدید', desc: 'درخواست وقت اضافهٔ تکلیف' },
  { key: 'dailyTexts', label: '📝 متن روزانه', desc: 'ثبت متن روزانهٔ جدید شاگرد' },
  { key: 'studentMsg', label: '💬 پیام شاگرد', desc: 'پیام آزاد شاگرد در ربات' },
  { key: 'absence', label: '🚫 اعلام غیبت', desc: 'غیبت با دلیل' },
  { key: 'birthday', label: '🎂 تولد شاگرد', desc: 'یادآوری روز تولد' },
  { key: 'errors', label: '🩺 خطا و سلامت', desc: 'خطاهای سیستم و کوری ربات' },
]

export const STUDENT_NOTIF_DEFS: { key: StudentNotifKey; label: string; desc: string }[] = [
  { key: 'classReminders', label: '📅 یادآوری کلاس', desc: 'قبل از وقت کلاس' },
  { key: 'classConfirm', label: '✅ کارت تایید کلاس', desc: 'کارت تایید وقت کلاس' },
  { key: 'taskReminders', label: '📚 یادآوری تکلیف', desc: 'تکالیف نزدیک به موعد' },
  { key: 'taskChecks', label: '🏆 نمره و بازخورد', desc: 'نتیجهٔ بررسی تکلیف' },
  { key: 'exams', label: '🧪 آزمون‌ها', desc: 'کارت آزمون جدید و نتیجهٔ آزمون' },
  { key: 'sessionSummary', label: '📋 خلاصهٔ جلسه', desc: 'خلاصهٔ کلاسِ برگزارشدهٔ امروز' },
  { key: 'driveAlerts', label: '☁️ هشدار درایو', desc: 'انقضا یا قطع اتصال گوگل درایو' },
  { key: 'surveys', label: '⭐ نظرسنجی جلسه', desc: 'پرسش پایان کلاس' },
  { key: 'diarioNudge', label: '📝 یادآور متن روزانه', desc: 'اگر متن امروز ننوشتی' },
  { key: 'streakGuard', label: '🔥 محافظ زنجیره', desc: 'هشدار قطع‌شدن زنجیره' },
  { key: 'birthday', label: '🎂 تبریک تولد', desc: 'پیام روز تولد' },
  { key: 'weeklyReport', label: '📊 گزارش هفتگی', desc: 'خلاصهٔ هفته' },
  { key: 'tickets', label: '🎫 پاسخ تیکت', desc: 'جواب تیکت‌های من' },
]

type TeacherNotifPrefs = Partial<Record<TeacherNotifKey, boolean>>

/** خواندن ماتریس اعلان استاد (Setting) — غایب = روشن */
export async function getTeacherNotifPrefs(): Promise<Record<TeacherNotifKey, boolean>> {
  const raw = (await getSetting<TeacherNotifPrefs>('teacherNotifs').catch(() => null)) || {}
  const out = {} as Record<TeacherNotifKey, boolean>
  for (const d of TEACHER_NOTIF_DEFS) out[d.key] = raw[d.key] !== false
  return out
}

/** تغییر یک کلید ماتریس استاد */
export async function setTeacherNotifPref(key: TeacherNotifKey, value: boolean): Promise<void> {
  const raw = (await getSetting<TeacherNotifPrefs>('teacherNotifs').catch(() => null)) || {}
  raw[key] = value
  await setSetting('teacherNotifs', raw)
}

/** آیا استاد برای این رویداد اعلان می‌خواهد؟ (غایب/خراب = روشن — سازگاری) */
export async function teacherNotifOn(key: TeacherNotifKey): Promise<boolean> {
  const raw = (await getSetting<TeacherNotifPrefs>('teacherNotifs').catch(() => null)) || {}
  return raw[key] !== false
}

/** خواندن ماتریس اعلان یک شاگرد (Student.notifPrefs) — غایب = روشن */
export function studentNotifPrefs(raw: string | null | undefined): Record<StudentNotifKey, boolean> {
  let parsed: Partial<Record<StudentNotifKey, boolean>> = {}
  if (raw) {
    try {
      parsed = JSON.parse(String(raw)) || {}
    } catch {
      parsed = {}
    }
  }
  const out = {} as Record<StudentNotifKey, boolean>
  for (const d of STUDENT_NOTIF_DEFS) out[d.key] = parsed[d.key] !== false
  return out
}

export function studentNotifOn(student: { notifPrefs: string | null }, key: StudentNotifKey): boolean {
  return studentNotifPrefs(student.notifPrefs)[key]
}

/** همان بررسی برای جایی که فقط studentId داریم (لازم نیست کل رکورد لود شود) */
export async function studentNotifOnById(studentId: string, key: StudentNotifKey): Promise<boolean> {
  const s = await db.student.findUnique({ where: { id: studentId }, select: { notifPrefs: true } }).catch(() => null)
  if (!s) return true
  return studentNotifOn(s, key)
}

/** تغییر یک کلید ماتریس شاگرد */
export async function setStudentNotifPref(studentId: string, key: StudentNotifKey, value: boolean): Promise<void> {
  const s = await db.student.findUnique({ where: { id: studentId }, select: { id: true, notifPrefs: true } })
  if (!s) return
  const prefs = studentNotifPrefs(s.notifPrefs)
  prefs[key] = value
  await db.student.update({ where: { id: studentId }, data: { notifPrefs: JSON.stringify(prefs) } })
}
