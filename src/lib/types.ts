export interface StudentDTO {
  id: string
  name: string
  email: string | null
  level: string | null
  notes: string | null
  token: string
  createdAt: string
}

export interface SessionDTO {
  id: string
  studentId: string
  studentName: string
  date: string
  durationMin: number
  topics: string
  notes: string | null
  createdAt: string
}

export interface TaskItemDTO {
  id: string
  text: string
  order: number
  done: boolean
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
  items: TaskItemDTO[]
  submission: SubmissionDTO | null
  createdAt: string
}

export interface StudentStats {
  totalMin: number
  sessionCount: number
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
  }
}

export interface StudentViewTask {
  id: string
  title: string
  dueDate: string | null
  status: TaskStatus
  sentAt: string | null
  items: TaskItemDTO[]
  submission: {
    driveLink: string | null
    note: string | null
    fileName: string | null
    submittedAt: string
    feedback: string | null
    quality: number | null
  } | null
}

export interface StudentViewData {
  name: string
  level: string | null
  teacherName: string
  tasks: StudentViewTask[]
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
