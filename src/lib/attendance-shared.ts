/**
 * حضور و غیاب پیشرفته — برچسب‌ها و تایپ‌های مشترک سرور/کلاینت.
 *
 * این فایل عمداً هیچ import از سرور (db و …) ندارد تا در باندلِ کلاینت هم
 * سبک و امن باشد. توابعِ سرور در `attendance.ts` هستند و از همین‌جا re-export
 * نمی‌شوند — UI باید مستقیم از این فایل وارد کند.
 * (ادغامِ PR#4 ثابت‌ها را در فایلِ دیتابیس‌دار ادغام کرده بود و بیلدِ کلاینت
 *  می‌شکست — جداسازی دوباره برقرار شد.)
 */

/** وضعیت حضور در یک جلسه — null یعنی ثبت‌نشده */
export type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused'

export type ArrivalStatus = AttendanceStatus

export const ATTENDANCE_STATUSES: AttendanceStatus[] = ['present', 'late', 'absent', 'excused']

export const ATTENDANCE_LABELS: Record<string, string> = {
  present: 'حاضر',
  late: 'تأخیر',
  absent: 'غیبت',
  excused: 'غیبت موجه',
}

export const ATTENDANCE_COLORS: Record<string, string> = {
  present: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  late: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  absent: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  excused: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300',
}

/**
 * SessionDTO + فیلدهای نسخهٔ مدیریت کلاس —
 * مسیرهای /api/schedule و /api/students/[id]/dossier این شکل را برمی‌گردانند.
 */
export interface Session360DTO {
  id: string
  studentId: string
  studentName: string
  date: string
  durationMin: number
  topics: string
  notes: string | null
  status: string
  createdAt?: string
  confirmStatus?: string | null
  confirmNote?: string | null
  attendance?: string | null
  lateMin?: number | null
  attendanceNote?: string | null
  /** نام استاد جایگزین (جایگزینی استاد) */
  substituteName?: string | null
  /** اگر این جلسه جبرانی است: شناسهٔ جلسهٔ لغوشده‌ای که جبران می‌کند */
  makeupForId?: string | null
  /** گروه کلاسی (کلاس گروهی) */
  groupId?: string | null
}
