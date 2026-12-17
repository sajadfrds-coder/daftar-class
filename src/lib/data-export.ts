import { db } from '@/lib/db'

/**
 * خروجی CSV/JSON از داده‌ها.
 */

export interface ExportResult {
  format: 'csv' | 'json'
  filename: string
  content: string
  mimeType: string
  rowCount: number
}

function toCsv(rows: Record<string, unknown>[], headers?: string[]): string {
  if (rows.length === 0) return ''
  const cols = headers || Object.keys(rows[0])
  const escape = (v: unknown): string => {
    const s = v === null || v === undefined ? '' : String(v)
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`
    }
    return s
  }
  const headerLine = cols.join(',')
  const dataLines = rows.map((r) => cols.map((c) => escape(r[c])).join(','))
  return [headerLine, ...dataLines].join('\n')
}

export async function exportStudents(format: 'csv' | 'json' = 'csv'): Promise<ExportResult> {
  const students = await db.student.findMany({
    where: { archived: false },
    select: {
      name: true, email: true, level: true, status: true, xp: true,
      createdAt: true, telegramChatId: true, parentEmail: true,
      teacherId: true, tags: true, learningStyle: true,
    },
    orderBy: { name: 'asc' },
  })

  const rows = students.map((s) => ({
    ...s,
    createdAt: s.createdAt.toISOString(),
    hasTelegram: Boolean(s.telegramChatId),
  }))

  if (format === 'json') {
    return {
      format, filename: `students-${Date.now()}.json`,
      content: JSON.stringify(rows, null, 2),
      mimeType: 'application/json', rowCount: rows.length,
    }
  }

  return {
    format, filename: `students-${Date.now()}.csv`,
    content: toCsv(rows),
    mimeType: 'text/csv; charset=utf-8', rowCount: rows.length,
  }
}

export async function exportSessions(format: 'csv' | 'json' = 'csv', from?: Date, to?: Date): Promise<ExportResult> {
  const where: Record<string, unknown> = {}
  if (from || to) {
    const date: Record<string, Date> = {}
    if (from) date.gte = from
    if (to) date.lte = to
    where.date = date
  }

  const sessions = await db.session.findMany({
    where: where as never,
    include: { student: { select: { name: true } } },
    orderBy: { date: 'desc' },
    take: 5000,
  })

  const rows = sessions.map((s) => ({
    date: s.date.toISOString(),
    student: s.student.name,
    durationMin: s.durationMin,
    topics: s.topics,
    status: s.status,
    arrivalStatus: s.arrivalStatus || '',
    lateMinutes: s.lateMinutes ?? '',
    billable: s.billable,
    confirmed: s.confirmStatus || '',
  }))

  if (format === 'json') {
    return {
      format, filename: `sessions-${Date.now()}.json`,
      content: JSON.stringify(rows, null, 2),
      mimeType: 'application/json', rowCount: rows.length,
    }
  }

  return {
    format, filename: `sessions-${Date.now()}.csv`,
    content: toCsv(rows),
    mimeType: 'text/csv; charset=utf-8', rowCount: rows.length,
  }
}

export async function exportTasks(format: 'csv' | 'json' = 'csv'): Promise<ExportResult> {
  const tasks = await db.task.findMany({
    include: {
      student: { select: { name: true } },
      submission: { select: { submittedAt: true, quality: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 5000,
  })

  const rows = tasks.map((t) => ({
    title: t.title,
    student: t.student.name,
    status: t.status,
    dueDate: t.dueDate?.toISOString() || '',
    submittedAt: t.submission?.submittedAt?.toISOString() || '',
    quality: t.submission?.quality ?? '',
    recurring: t.recurring,
    createdAt: t.createdAt.toISOString(),
  }))

  if (format === 'json') {
    return {
      format, filename: `tasks-${Date.now()}.json`,
      content: JSON.stringify(rows, null, 2),
      mimeType: 'application/json', rowCount: rows.length,
    }
  }

  return {
    format, filename: `tasks-${Date.now()}.csv`,
    content: toCsv(rows),
    mimeType: 'text/csv; charset=utf-8', rowCount: rows.length,
  }
}

export async function exportPayments(format: 'csv' | 'json' = 'csv'): Promise<ExportResult> {
  const payments = await db.payment.findMany({
    include: { student: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
    take: 5000,
  })

  const rows = payments.map((p) => ({
    student: p.student.name,
    amount: p.amount,
    kind: p.kind,
    status: p.status,
    method: p.method || '',
    source: p.source,
    paidAt: p.paidAt?.toISOString() || '',
    createdAt: p.createdAt.toISOString(),
  }))

  if (format === 'json') {
    return {
      format, filename: `payments-${Date.now()}.json`,
      content: JSON.stringify(rows, null, 2),
      mimeType: 'application/json', rowCount: rows.length,
    }
  }

  return {
    format, filename: `payments-${Date.now()}.csv`,
    content: toCsv(rows),
    mimeType: 'text/csv; charset=utf-8', rowCount: rows.length,
  }
}

/** Export همهٔ داده‌ها در یک JSON (backup کامل) */
export async function exportFullBackup(): Promise<ExportResult> {
  const [
    students, sessions, tasks, submissions, payments,
    grades, dailyTexts, exams, handouts, resources,
  ] = await Promise.all([
    db.student.findMany(),
    db.session.findMany(),
    db.task.findMany(),
    db.submission.findMany(),
    db.payment.findMany(),
    db.gradeEntry.findMany(),
    db.dailyText.findMany(),
    db.exam.findMany(),
    db.handout.findMany(),
    db.resource.findMany(),
  ])

  const backup = {
    version: '2.0',
    exportedAt: new Date().toISOString(),
    counts: {
      students: students.length, sessions: sessions.length, tasks: tasks.length,
      submissions: submissions.length, payments: payments.length, grades: grades.length,
    },
    data: { students, sessions, tasks, submissions, payments, grades, dailyTexts, exams, handouts, resources },
  }

  const content = JSON.stringify(backup, null, 2)
  return {
    format: 'json',
    filename: `full-backup-${Date.now()}.json`,
    content,
    mimeType: 'application/json',
    rowCount: content.length,
  }
}
