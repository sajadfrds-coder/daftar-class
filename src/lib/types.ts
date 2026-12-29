export interface StudentDTO {
  id: string
  name: string
  email: string | null
  level: string | null
  notes: string | null
  // دور ۲۲ (P0-4): توکن‌ها از payload داشبورد حذف شدند — فقط از
  // getStudentTokens(id) در لحظهٔ نیاز (QR/کپی لینک/ایمیل) می‌آیند
  token?: string
  parentToken?: string | null
  telegramChatId: string | null
  createdAt: string
  // پروفایل کامل
  birthYear: number | null
  goal: string | null
  materials: string | null
  photoPath: string | null
  status: string
  monthlyGoalMinutes: number | null
  // ارتباط والدین + پیوند خانوادگی
  parentEmail: string | null
  parentChatId: string | null
  familyKey: string | null
  // مالک در حالت چند-استاد
  teacherId: string | null
  // ——— ربات تلگرام نسخهٔ ۴ ———
  /** تولد شمسی «ماه/روز» مثل "3/12" — برای پیام تبریک خودکار */
  birthday?: string | null
  /** امتیاز تجمعی فعالیت‌ها */
  xp?: number
  /** رکورد شخصی تمرین (دقیقه) */
  recordPracticeMin?: number
  /** نشان‌های گرفته‌شده (JSON) */
  badges?: string | null
  /** حالت سکوت تا این زمان */
  silencioUntil?: string | null
  /** دسترسی‌های تفصیلی این شاگرد در ربات و وب (JSON — null = همه فعال) */
  permissions?: string | null
}

/** وضعیت شاگرد: فعال | معلق | تمام‌شده */
export type StudentStatus = 'active' | 'paused' | 'finished'

export const STUDENT_STATUS_LABELS: Record<string, string> = {
  active: 'فعال',
  paused: 'معلق',
  finished: 'تمام‌شده',
}

export const STUDENT_STATUS_COLORS: Record<string, string> = {
  active: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  paused: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  finished: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
}

/** وضعیت جلسه: برگزار | لغو | جبرانی */
export type SessionStatus = 'held' | 'canceled' | 'makeup'

export const SESSION_STATUS_LABELS: Record<string, string> = {
  held: 'برگزار شد',
  canceled: 'لغو',
  makeup: 'جبرانی',
}

export const SESSION_STATUS_COLORS: Record<string, string> = {
  held: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  canceled: 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300',
  makeup: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300',
}

export interface SessionDTO {
  id: string
  studentId: string
  studentName: string
  date: string
  durationMin: number
  topics: string
  notes: string | null
  status: string
  createdAt: string
  // ——— تایید وقت کلاس از تلگرام ———
  /** pending | confirmed | rejected | resched | null (ارسال نشده) */
  confirmStatus?: string | null
  confirmSentAt?: string | null
  confirmAnswerAt?: string | null
  /** متن پیشنهاد زمان دیگر (وقتی confirmStatus = resched) */
  confirmNote?: string | null
}

export interface TaskItemDTO {
  id: string
  text: string
  order: number
  done: boolean
  /** زمان تیک‌خوردن — برای نقشهٔ حرارتی */
  doneAt?: string | null
  /** سختی: 1 آسان | 2 متوسط | 3 سخت */
  difficulty: number | null
  /** خودارزیابی شاگرد: 1 راحت | 2 متوسط | 3 سخت */
  confidence: number | null
}

export interface TaskAttachmentDTO {
  id: string
  fileName: string
  filePath: string
}

/** دور ۷۸ — ردیف دفتر کل مبادلهٔ اسناد (GET /api/drive-exchange/list) */
export interface DriveExchangeDTO {
  id: string
  studentId: string
  studentName: string
  taskId: string | null
  /** outbound = استاد→شاگرد | inbound = شاگرد→استاد */
  direction: 'outbound' | 'inbound'
  /** document | homework | feedback | audio | image */
  kind: string
  fileName: string
  /** کلید ذخیره — دانلود با /api/files/<filePath> */
  filePath: string
  mimeType: string
  fileSize: number
  caption: string | null
  teacherDriveLink: string | null
  studentDriveLink: string | null
  studentFolderLink: string | null
  source: string
  /** دور ۸۵ — نمرهٔ سند: ۱ تا ۵ یا null (بررسی‌نشده) */
  grade: number | null
  /** دور ۸۵ — مُهرِ زمانِ نمره */
  gradedAt: string | null
  /** دور ۸۵ — بازخوردِ متنیِ استاد */
  feedback: string | null
  /** دور ۸۲ — در بستهٔ تصحیح گرفته/بایگانی شده است */
  archived: boolean
  archivedAt: string | null
  deliveredAt: string
  createdAt: string
}

/** دور ۷۸ — آمار مبادلات (چیپ‌های بالای تب درایو) */
export interface DriveExchangeStatsDTO {
  outboundCount: number
  inboundCount: number
  totalBytes: number
  lastExchangeAt: string | null
}

export interface TaskTemplateDTO {
  id: string
  name: string
  items: string[]
  createdAt: string
}

export interface SubmissionDTO {
  id: string
  taskId: string
  driveLink: string | null
  note: string | null
  fileName: string | null
  filePath: string | null
  quality: number | null
  feedback: string | null
  audioPath: string | null
  audioName: string | null
  /** زمان تمرین اعلام‌شدهٔ شاگرد (ثانیه) */
  practiceSeconds: number | null
  /** پاسخ صوتی استاد */
  feedbackAudioPath: string | null
  feedbackAudioName: string | null
  submittedAt: string
  checkedAt: string | null
  /** نوبت تحویل — با هر ارسال مجدد یکی اضافه می‌شود (دور ۸۱ در نمایش عمومی) */
  attemptNo?: number
  /** دور ۸۱ — زمانِ آخرین «بازگشت برای اصلاح» استاد (null = هرگز برگشت نخورده) */
  returnedAt?: string | null
  /** دور ۸۱ — یادداشت اصلاحی استاد در آخرین بازگشت */
  revisionNote?: string | null
}

export type TaskStatus = 'pending' | 'submitted' | 'checked'

export interface TaskEditDTO {
  id: string
  summary: string
  at: string
}

export interface TaskDTO {
  id: string
  studentId: string
  studentName: string
  studentEmail: string | null
  title: string
  dueDate: string | null
  status: TaskStatus
  sentAt: string | null
  sentVia: string | null
  // تکرار هفتگی
  recurring: boolean
  recurringWeekday: number | null
  recurringDueDays: number | null
  parentTaskId: string | null
  remindedAt: string | null
  /** ۰ = هیچ، ۱ = یادآوری ۲۴س، ۲ = یادآوری ۶س */
  reminderCount: number
  /** تکلیف وابسته — تا تحویل آن قفل است */
  dependsOnTaskId: string | null
  /** تمرین جفتی — تکالیف با pairId یکسان هم‌تمرین‌اند */
  pairId: string | null
  // ——— ربات تلگرام ———
  /** آخرین ارسال کارت تکلیف در تلگرام */
  tgSentAt?: string | null
  /** دقیقه‌های اعلام‌شدهٔ شاگرد برای همین تکلیف (هر تکلیف جداگانه) */
  timeSpentMin?: number | null
  timeReportedAt?: string | null
  attachments: TaskAttachmentDTO[]
  items: TaskItemDTO[]
  submission: SubmissionDTO | null
  edits: TaskEditDTO[]
  createdAt: string
}

export interface StudentStats {
  totalMin: number
  sessionCount: number
  canceledCount: number
  taskCount: number
  submittedCount: number
  checkedCount: number
  pendingCount: number
  avgQuality: number | null
  lastSessionDate: string | null
}

export interface StudentWithStats extends StudentDTO {
  stats: StudentStats
}

export interface SmtpSettings {
  host: string
  port: number
  user: string
  pass: string
  from: string
}

export interface DriveSettings {
  clientId: string
  clientSecret: string
  refreshToken?: string
  /** جیمیل گوگلِ استاد — پوشه‌های درایوِ شاگردها برای بررسی با این هم‌رسان می‌شود (نسخهٔ ۱۵) */
  teacherEmail?: string
}

export interface TeacherDTO {
  id: string
  name: string
  hasPassword: boolean
  /** نقش: owner | teacher | viewer */
  role?: string
  /** دسترسی‌های تفصیلی (نسخهٔ ۱۴) — key → فعال؟ */
  permissions?: Record<string, boolean>
}

export interface AppData {
  students: StudentWithStats[]
  sessions: SessionDTO[]
  tasks: TaskDTO[]
  templates: TaskTemplateDTO[]
  teachers: TeacherDTO[]
  currentTeacher: TeacherDTO | null
  settings: {
    teacherName: string
    smtpConfigured: boolean
    smtpFrom: string | null
    /** مرحلهٔ ۵ ممیزی: پیش‌پرکردنِ فرم SMTP — رمز هرگز از API برنمی‌گردد */
    smtpUser: string | null
    smtpHost: string
    smtpPort: number
    driveConfigured: boolean
    driveConnected: boolean
    /** آدرس عمومی مؤثر که لینک‌های شاگرد از آن ساخته می‌شود */
    publicBaseUrl: string | null
    /** مقدار خام تنظیم استاد؛ null = تنظیم نشده، '' = خودکار */
    publicBaseUrlRaw?: string | null
    telegramConfigured: boolean
    telegramBotUsername: string | null
    telegramChannelConfigured: boolean
  }
}

/**
 * دور ۸۷ — یک فایلِ تحویلِ چندفایلی (SubmissionFile) در نمایِ شاگرد:
 * نامِ نهاییِ <پایه>_<نوبت>.<پسوند>، کلیدِ ذخیره برای دانلود، لینکِ
 * درایو (اگر روی درایوی استاد ذخیره شد) و شمارهٔ فایل در دسته.
 */
export interface SubmissionFileLiteDTO {
  fileName: string
  /** کلید ذخیره — دانلود با /api/files/<filePath>?s=token */
  filePath: string
  fileSize: number
  mimeType: string
  /** لینک view گوگل درایو (فقط ذخیره‌های drv-) یا null */
  driveLink: string | null
  /** شمارهٔ فایل در این تحویل (۱، ۲، ۳…) */
  fileNumber: number
}

export interface StudentViewTask {
  id: string
  title: string
  dueDate: string | null
  status: TaskStatus
  sentAt: string | null
  /** قفل با تکلیف وابسته */
  locked: boolean
  lockedByTitle: string | null
  /** هم‌تمرینی‌های تمرین جفتی */
  pairPartners?: string[]
  items: TaskItemDTO[]
  attachments: TaskAttachmentDTO[]
  submission: {
    driveLink: string | null
    note: string | null
    fileName: string | null
    audioPath: string | null
    audioName: string | null
    feedbackAudioPath: string | null
    feedbackAudioName: string | null
    practiceSeconds: number | null
    submittedAt: string
    feedback: string | null
    quality: number | null
    // دور ۸۱ — نوبت تحویل + برگشت برای اصلاح
    attemptNo?: number
    returnedAt?: string | null
    revisionNote?: string | null
    // دور ۸۳ — لینک آینهٔ درایوِ خودِ شاگرد (اگر آینه شد)
    studentDriveLink?: string | null
    // دور ۸۷ — فایل‌های تحویلِ چندفایلی (خالی/غایب = تحویلِ بدون فایل یا قدیمی)
    files?: SubmissionFileLiteDTO[]
  } | null
}

export interface StudentViewData {
  name: string
  level: string | null
  teacherName: string
  photoPath: string | null
  monthlyGoalMinutes: number | null
  /** مجموع دقیقه‌های تمرین این ماه شمسی */
  monthPracticeMinutes: number
  telegramBotUsername: string | null
  telegramConnected: boolean
  /** وضعیت گوگل درایو شخصی (نسخهٔ ۱۵) */
  googleDrive?: { connected: boolean; email: string | null; filesCount: number }
  /** دسترسی‌های تفصیلی این شاگرد (نسخهٔ ۱۴) — key → فعال؟ */
  permissions?: Record<string, boolean> | null
  /** رتبهٔ ماه شمسی در کلاس */
  monthRank?: { rank: number; total: number; points: number }
  /** جلسات اخیر (نظرسنجی/تقویم) */
  sessions?: {
    id: string
    date: string
    topics: string
    durationMin: number
    rating: number | null
  }[]
  /** کلاس‌های پیش‌رو + وضعیت تایید شاگرد (null | pending | confirmed | resched) */
  upcomingSessions?: {
    id: string
    date: string
    topics: string
    durationMin: number
    confirmStatus: string | null
  }[]
  /** جلسه‌ای که منتظر نظرسنجی است */
  feedbackRequest?: { sessionId: string; date: string; topics: string } | null
  tasks: StudentViewTask[]
}

/** منبع کتابخانهٔ کلاس */
export interface ResourceDTO {
  id: string
  title: string
  description: string | null
  tags: string | null
  fileName: string
  filePath: string
  sizeBytes: number
  createdAt: string
}

export interface ParentChildData {
  name: string
  level: string | null
  teacherName: string
  stats: {
    sessionCount: number
    totalHours: number
    canceledCount: number
    taskCount: number
    submittedCount: number
    pendingCount: number
    avgQuality: number | null
    monthPracticeMinutes: number
    monthlyGoalMinutes: number | null
    points: number
    streakDays: number
  }
  sessions: { date: string; durationMin: number; topics: string; status: string }[]
  tasks: {
    title: string
    dueDate: string | null
    status: TaskStatus
    quality: number | null
    feedback: string | null
    submittedAt: string | null
  }[]
}

/** وضعیت اتصال تلگرامِ والد — برای دکمهٔ «فعال‌کردن اعلان» در صفحهٔ والدین */
export interface ParentTelegramInfo {
  botUsername: string | null
  connected: boolean
  /** کدی که والد به ربات /start می‌کند: p-<parentToken> یا f-<familyKey> */
  connectCode: string | null
}

/** پاسخ صفحهٔ والدین — تک‌فرزند یا کل خانواده */
export interface ParentViewData {
  family: boolean
  children: ParentChildData[]
  telegram?: ParentTelegramInfo
}

export const PERSIAN_MONTHS = [
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
]

export const DIFFICULTY_LABELS: Record<number, string> = {
  1: 'آسان',
  2: 'متوسط',
  3: 'سخت',
}

export const CONFIDENCE_EMOJI: Record<number, string> = {
  1: '😊',
  2: '😐',
  3: '😟',
}

export const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: 'در انتظار تحویل',
  submitted: 'تحویل داده',
  checked: 'بررسی شد',
}

export const STATUS_COLORS: Record<TaskStatus, string> = {
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  submitted: 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300',
  checked: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
}
