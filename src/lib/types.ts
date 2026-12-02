export interface StudentDTO {
  id: string
  name: string
  email: string | null
  level: string | null
  notes: string | null
  token: string
  parentToken: string | null
  telegramChatId: string | null
  createdAt: string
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
}

export interface TaskItemDTO {
  id: string
  text: string
  order: number
  done: boolean
}

export interface TaskAttachmentDTO {
  id: string
  fileName: string
  filePath: string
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
  submittedAt: string
  checkedAt: string | null
}

export type TaskStatus = 'pending' | 'submitted' | 'checked'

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
  attachments: TaskAttachmentDTO[]
  items: TaskItemDTO[]
  submission: SubmissionDTO | null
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
}

export interface AppData {
  students: StudentWithStats[]
  sessions: SessionDTO[]
  tasks: TaskDTO[]
  templates: TaskTemplateDTO[]
  settings: {
    teacherName: string
    smtpConfigured: boolean
    smtpFrom: string | null
    driveConfigured: boolean
    driveConnected: boolean
    /** آدرس عمومی مؤثر که لینک‌های شاگرد از آن ساخته می‌شود */
    publicBaseUrl: string | null
    /** مقدار خام تنظیم استاد؛ null = تنظیم نشده، '' = خودکار */
    publicBaseUrlRaw?: string | null
    telegramConfigured: boolean
    telegramBotUsername: string | null
  }
}

export interface StudentViewTask {
  id: string
  title: string
  dueDate: string | null
  status: TaskStatus
  sentAt: string | null
  items: TaskItemDTO[]
  attachments: TaskAttachmentDTO[]
  submission: {
    driveLink: string | null
    note: string | null
    fileName: string | null
    audioPath: string | null
    audioName: string | null
    submittedAt: string
    feedback: string | null
    quality: number | null
  } | null
}

export interface StudentViewData {
  name: string
  level: string | null
  teacherName: string
  telegramBotUsername: string | null
  telegramConnected: boolean
  tasks: StudentViewTask[]
}

export interface ParentViewData {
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
