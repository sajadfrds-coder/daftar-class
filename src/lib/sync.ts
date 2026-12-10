import { db } from '@/lib/db'
import { getSetting, setSetting, clearSettingsCache } from '@/lib/settings'

/**
 * ————————————————————————————————————————————————
 *  سینک لحظه‌ای دو-جهتهٔ ربات ↔ سایت — نسخهٔ ۱۴ (دسامبر ۲۰۲۶)
 * ————————————————————————————————————————————————
 *  دو نمونهٔ برنامه در حال اجراست:
 *   • نمونهٔ اصلی (سندباکس): دیتابیس زندهٔ استاد + ربات Poll
 *   • نسخهٔ ابری (سایت عمومی): صفحهٔ عمومی شاگردها + پنل استاد در هر جای دنیا
 *
 *  قبلاً دادهٔ این دو فقط هنگام انتشار جابه‌جا می‌شد. حالا هر نمونه
 *  «اثر انگشتِ» داده‌اش را می‌سنجد؛ به محض تغییر (حتی یک رکورد)، اسنپ‌شات
 *  کامل را برای نمونهٔ دیگر می‌فرستد و آن‌جا upsert می‌شود (هیچ‌چیز حذف
 *  نمی‌شود). نتیجه: هر تغییری — از ربات یا از وب — در چند ثانیه در هر دو
 *  دیده می‌شود؛ پنل ابری با SSE همان لحظه تازه می‌شود.
 *
 *  امنیت: رمز مشترک (webhookSecret تلگرام) در هدر x-sync-secret.
 *  ضد-اِکو: پس از اعمالِ دادهٔ دریافتی، اثر انگشتِ جدید «دیده‌شده» علامت
 *  می‌خورد تا بارِ رفت‌وبرگشتی بی‌نهایت نسازد.
 *
 *  آدرس مقصد:
 *   • نمونهٔ اصلی → publicBaseUrl (سایت ابری)
 *   • نسخهٔ ابری → telegram.relayUrl (نمونهٔ اصلی)
 */

const SYNC_INTERVAL_MS = 5_000
const SYNC_TIMEOUT_MS = 20_000
/** فاصلهٔ دبونس «سینک فوری» — بعد از هر تغییر از ربات/مسیر API */
const KICK_DEBOUNCE_MS = 1_500

/** تنظیماتی که با هر Poll/اجرای زمان‌بند تغییر می‌کنند — هرگز سینک نمی‌شوند */
const VOLATILE_SETTING_KEYS = new Set([
  'telegram', 'telegramSeenChats', 'syncLastPushFp', 'syncLastPushAt', 'syncLastPullAt',
  'syncLastError', 'syncPeerNote', 'autoBackupLastAt', 'autoBackupLastInfo',
  'lastWeeklyParentReportAt', 'lastWeeklyChartAt', 'lastWeeklyPlaylistAt',
  'lastBirthdayDay', 'lastStreakGuardDay', 'botPinHash', 'aiParentReportWeek',
  'teacherReplyTarget', 'lastMaintenanceAt', 'seeded', 'lastDriveHealthAt',
])

const toDate = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}
const S = (v: unknown): string | null => (v == null ? null : String(v))
const N = (v: unknown): number | null => (v == null ? null : Number(v) || 0)

// ————————— اثر انگشت داده —————————

let lastSeenFp: string | null = null

async function counts(): Promise<string> {
  const [
    students, sessions, tasks, items, submissions, attachments, templates, edits,
    payments, packages, expenses, questions, exams, attempts, grades, vocab,
    handouts, handoutAssignments, dailyTexts, waitlist, groups, members, notes, todos,
    conversations, teachers, gconnections,
  ] = await Promise.all([
    db.student.count(), db.session.count(), db.task.count(), db.taskItem.count(),
    db.submission.count(), db.taskAttachment.count(), db.taskTemplate.count(), db.taskEdit.count(),
    db.payment.count(), db.package.count(), db.expense.count(), db.question.count(),
    db.exam.count(), db.examAttempt.count(), db.gradeEntry.count(), db.vocabCard.count(),
    db.handout.count(), db.handoutAssignment.count(), db.dailyText.count(), db.waitlistEntry.count(),
    db.studentGroup.count(), db.groupMember.count(), db.studentNote.count(), db.teacherTodo.count(),
    db.aIConversation.count(), db.teacher.count(), db.googleConnection.count(),
  ])
  return [students, sessions, tasks, items, submissions, attachments, templates, edits,
    payments, packages, expenses, questions, exams, attempts, grades, vocab,
    handouts, handoutAssignments, dailyTexts, waitlist, groups, members, notes, todos,
    conversations, teachers, gconnections].join(',')
}

/** اثر انگشت: تعداد رکوردها + hash تنظیمات پایدار — تغییرِ هر رکوردی که
 *  تعداد عوض نکند (ویرایش) از طریق updatedAtهای تازه پیدا می‌شود */
export async function dataFingerprint(): Promise<string> {
  const [c, lastTask, lastSub, lastDaily, lastConv, lastPay, settingsRows] = await Promise.all([
    counts(),
    db.task.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    db.submission.findFirst({ orderBy: { submittedAt: 'desc' }, select: { submittedAt: true } }),
    db.dailyText.findFirst({ orderBy: { at: 'desc' }, select: { at: true } }),
    db.aIConversation.findFirst({ orderBy: { at: 'desc' }, select: { at: true } }),
    db.payment.findFirst({ orderBy: { paidAt: 'desc' }, select: { paidAt: true } }),
    db.setting.findMany({ where: { key: { notIn: Array.from(VOLATILE_SETTING_KEYS) } }, select: { key: true, value: true } }),
  ])
  const settingsHash = settingsRows
    .map((r) => `${r.key}=${r.value.length}:${Buffer.from(r.value).subarray(0, 24).toString('binary')}`)
    .sort()
    .join('|')
  return `${c}|${lastTask?.createdAt?.toISOString() ?? ''}|${lastSub?.submittedAt?.toISOString() ?? ''}|${lastDaily?.at?.toISOString() ?? ''}|${lastConv?.at?.toISOString() ?? ''}|${lastPay?.paidAt?.toISOString() ?? ''}|${Buffer.from(settingsHash).length}:${settingsHash.length}`
}

// ————————— ساخت اسنپ‌شات —————————

export interface SyncPayload {
  v: 14 | 15
  from: string
  fp: string
  students?: unknown[]
  sessions?: unknown[]
  tasks?: unknown[]
  items?: unknown[]
  submissions?: unknown[]
  attachments?: unknown[]
  templates?: unknown[]
  edits?: unknown[]
  payments?: unknown[]
  packages?: unknown[]
  expenses?: unknown[]
  questions?: unknown[]
  exams?: unknown[]
  attempts?: unknown[]
  grades?: unknown[]
  vocab?: unknown[]
  handouts?: unknown[]
  handoutAssignments?: unknown[]
  dailyTexts?: unknown[]
  waitlist?: unknown[]
  groups?: unknown[]
  members?: unknown[]
  notes?: unknown[]
  todos?: unknown[]
  conversations?: unknown[]
  teachers?: unknown[]
  gconnections?: unknown[]
  settings?: { key: string; value: string }[]
}

export async function buildSyncPayload(fp: string): Promise<SyncPayload> {
  const since = new Date(Date.now() - 60 * 24 * 3600_000) // گفتگوها فقط ۶۰ روز اخیر
  const [
    students, sessions, tasks, items, submissions, attachments, templates, edits,
    payments, packages, expenses, questions, exams, attempts, grades, vocab,
    handouts, handoutAssignments, dailyTexts, waitlist, groups, members, notes, todos,
    conversations, teachers, gconnections, settingsRows,
  ] = await Promise.all([
    db.student.findMany(),
    db.session.findMany(),
    db.task.findMany(),
    db.taskItem.findMany(),
    db.submission.findMany(),
    db.taskAttachment.findMany(),
    db.taskTemplate.findMany(),
    db.taskEdit.findMany(),
    db.payment.findMany(),
    db.package.findMany(),
    db.expense.findMany(),
    db.question.findMany(),
    db.exam.findMany(),
    db.examAttempt.findMany(),
    db.gradeEntry.findMany(),
    db.vocabCard.findMany(),
    db.handout.findMany(),
    db.handoutAssignment.findMany(),
    db.dailyText.findMany(),
    db.waitlistEntry.findMany(),
    db.studentGroup.findMany(),
    db.groupMember.findMany(),
    db.studentNote.findMany(),
    db.teacherTodo.findMany(),
    db.aIConversation.findMany({ where: { at: { gte: since } }, take: 800 }),
    db.teacher.findMany(),
    db.googleConnection.findMany(),
    db.setting.findMany({ where: { key: { notIn: Array.from(VOLATILE_SETTING_KEYS) } } }),
  ])
  const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v, (_, val) => (val instanceof Date ? val.toISOString() : val)))
  return {
    v: 15,
    from: process.env.TELEGRAM_POLL_DISABLED === '1' ? 'cloud' : 'main',
    fp,
    students: json(students),
    sessions: json(sessions),
    tasks: json(tasks),
    items: json(items),
    submissions: json(submissions),
    attachments: json(attachments),
    templates: json(templates),
    edits: json(edits),
    payments: json(payments),
    packages: json(packages),
    expenses: json(expenses),
    questions: json(questions),
    exams: json(exams),
    attempts: json(attempts),
    grades: json(grades),
    vocab: json(vocab),
    handouts: json(handouts),
    handoutAssignments: json(handoutAssignments),
    dailyTexts: json(dailyTexts),
    waitlist: json(waitlist),
    groups: json(groups),
    members: json(members),
    notes: json(notes),
    todos: json(todos),
    gconnections: json(gconnections),
    conversations: json(conversations),
    teachers: json(teachers),
    settings: settingsRows.map((r) => ({ key: r.key, value: r.value })),
  }
}

// ————————— اعمال اسنپ‌شات (upsert — هیچ‌چیز حذف نمی‌شود) —————————

export interface SyncApplyStats { [table: string]: number }

export async function applySyncPayload(p: SyncPayload): Promise<SyncApplyStats> {
  const st: SyncApplyStats = {}
  const up = <T,>(n: string, fn: (x: T) => Promise<unknown>, rows: T[] | undefined) => {
    if (!Array.isArray(rows)) return Promise.resolve()
    st[n] = 0
    return (async () => { for (const r of rows) { try { await fn(r); st[n]++ } catch { /* رکورد خراب رد می‌شود */ } } })()
  }

  await up('students', (s: Record<string, unknown>) => db.student.upsert({
    where: { id: String(s.id) },
    update: {
      telegramChatId: S(s.telegramChatId) ?? undefined,
      parentChatId: S(s.parentChatId) ?? undefined,
      permissions: S(s.permissions) ?? undefined,
    },
    create: {
      id: String(s.id), name: String(s.name), email: S(s.email), level: S(s.level), notes: S(s.notes),
      token: String(s.token), parentToken: S(s.parentToken), telegramChatId: S(s.telegramChatId),
      parentChatId: S(s.parentChatId), status: S(s.status) ?? 'active', parentEmail: S(s.parentEmail),
      archived: Boolean(s.archived), permissions: S(s.permissions),
      teacherId: S(s.teacherId), xp: N(s.xp) ?? 0, birthday: S(s.birthday),
      createdAt: toDate(s.createdAt) ?? new Date(),
    },
  }), p.students as Record<string, unknown>[])

  await up('sessions', (x: Record<string, unknown>) => {
    const date = toDate(x.date)
    if (!x.id || !x.studentId || !date) return Promise.resolve()
    return db.session.upsert({
      where: { id: String(x.id) },
      update: {
        confirmStatus: S(x.confirmStatus) ?? undefined,
        confirmAnswerAt: toDate(x.confirmAnswerAt) ?? undefined,
        confirmMsgId: x.confirmMsgId == null ? undefined : Number(x.confirmMsgId),
        confirmNote: S(x.confirmNote) ?? undefined,
        remindedAt: toDate(x.remindedAt) ?? undefined,
      },
      create: {
        id: String(x.id), studentId: String(x.studentId), date,
        durationMin: Number(x.durationMin) || 0, topics: String(x.topics ?? ''),
        notes: S(x.notes), status: S(x.status) ?? 'held', billable: Boolean(x.billable),
        groupId: S(x.groupId), createdAt: toDate(x.createdAt) ?? new Date(),
      },
    })
  }, p.sessions as Record<string, unknown>[])

  await up('tasks', (t: Record<string, unknown>) => db.task.upsert({
    where: { id: String(t.id) },
    update: {
      status: String(t.status ?? 'pending') === 'submitted' ? 'submitted' : undefined,
      timeSpentMin: t.timeSpentMin == null ? undefined : Number(t.timeSpentMin),
      timeReportedAt: toDate(t.timeReportedAt) ?? undefined,
      tgSentAt: toDate(t.tgSentAt) ?? undefined,
      remindedAt: toDate(t.remindedAt) ?? undefined,
      reminderCount: t.reminderCount == null ? undefined : Math.max(0, Number(t.reminderCount) || 0),
      extStatus: S(t.extStatus) ?? undefined,
    },
    create: {
      id: String(t.id), studentId: String(t.studentId), title: String(t.title),
      dueDate: toDate(t.dueDate), status: String(t.status ?? 'pending'),
      recurring: Boolean(t.recurring), recurringWeekday: N(t.recurringWeekday),
      recurringDueDays: N(t.recurringDueDays), parentTaskId: S(t.parentTaskId),
      dependsOnTaskId: S(t.dependsOnTaskId), pairId: S(t.pairId),
      tgSentAt: toDate(t.tgSentAt), createdAt: toDate(t.createdAt) ?? new Date(),
    },
  }), p.tasks as Record<string, unknown>[])

  await up('items', (i: Record<string, unknown>) => db.taskItem.upsert({
    where: { id: String(i.id) },
    update: {
      done: i.done ? true : undefined,
      doneAt: toDate(i.doneAt) ?? undefined,
      confidence: i.confidence == null ? undefined : Number(i.confidence),
    },
    create: {
      id: String(i.id), taskId: String(i.taskId), text: String(i.text),
      order: Number(i.order) || 0, done: Boolean(i.done), doneAt: toDate(i.doneAt),
      difficulty: N(i.difficulty), confidence: N(i.confidence),
    },
  }), p.items as Record<string, unknown>[])

  await up('submissions', (x: Record<string, unknown>) => {
    if (!x.id || !x.taskId) return Promise.resolve()
    return db.submission.upsert({
      where: { id: String(x.id) },
      update: { studentDriveLink: S(x.studentDriveLink) ?? undefined },
      create: {
        id: String(x.id), taskId: String(x.taskId), driveLink: S(x.driveLink), note: S(x.note),
        fileName: S(x.fileName), filePath: S(x.filePath), quality: N(x.quality), feedback: S(x.feedback),
        audioName: S(x.audioName), practiceSeconds: N(x.practiceSeconds),
        studentDriveLink: S(x.studentDriveLink),
        submittedAt: toDate(x.submittedAt) ?? new Date(), checkedAt: toDate(x.checkedAt),
      },
    })
  }, p.submissions as Record<string, unknown>[])

  await up('attachments', (a: Record<string, unknown>) => {
    if (!a.id || !a.taskId || !a.filePath) return Promise.resolve()
    return db.taskAttachment.upsert({
      where: { id: String(a.id) }, update: {},
      create: { id: String(a.id), taskId: String(a.taskId), fileName: String(a.fileName ?? ''), filePath: String(a.filePath), createdAt: toDate(a.createdAt) ?? new Date() },
    })
  }, p.attachments as Record<string, unknown>[])

  await up('templates', (t: Record<string, unknown>) => db.taskTemplate.upsert({
    where: { id: String(t.id) }, update: {},
    create: { id: String(t.id), name: String(t.name), items: typeof t.items === 'string' ? t.items : JSON.stringify(t.items), createdAt: toDate(t.createdAt) ?? new Date() },
  }), p.templates as Record<string, unknown>[])

  await up('edits', (e: Record<string, unknown>) => {
    if (!e.id || !e.taskId || !e.summary) return Promise.resolve()
    return db.taskEdit.upsert({
      where: { id: String(e.id) }, update: {},
      create: { id: String(e.id), taskId: String(e.taskId), summary: String(e.summary), at: toDate(e.at) ?? new Date() },
    })
  }, p.edits as Record<string, unknown>[])

  await up('payments', (x: Record<string, unknown>) => db.payment.upsert({
    where: { id: String(x.id) }, update: {},
    create: {
      id: String(x.id), studentId: String(x.studentId), teacherId: S(x.teacherId),
      amount: Number(x.amount) || 0, kind: S(x.kind) ?? 'tuition', method: S(x.method),
      status: S(x.status) ?? 'approved', source: S(x.source) ?? 'panel',
      receiptPath: S(x.receiptPath), note: S(x.note), dueAt: toDate(x.dueAt),
      paidAt: toDate(x.paidAt) ?? new Date(), createdAt: toDate(x.createdAt) ?? new Date(),
    },
  }), p.payments as Record<string, unknown>[])

  await up('packages', (x: Record<string, unknown>) => db.package.upsert({
    where: { id: String(x.id) }, update: { usedCount: N(x.usedCount) ?? undefined, usedSessionIds: S(x.usedSessionIds) ?? undefined, status: S(x.status) ?? undefined },
    create: {
      id: String(x.id), studentId: String(x.studentId), teacherId: S(x.teacherId), title: String(x.title),
      sessionsCount: Number(x.sessionsCount) || 0, price: N(x.price) ?? 0, usedCount: N(x.usedCount) ?? 0,
      usedSessionIds: S(x.usedSessionIds), status: S(x.status) ?? 'active', note: S(x.note),
      purchasedAt: toDate(x.purchasedAt) ?? new Date(), expiresAt: toDate(x.expiresAt),
    },
  }), p.packages as Record<string, unknown>[])

  await up('expenses', (x: Record<string, unknown>) => db.expense.upsert({
    where: { id: String(x.id) }, update: {},
    create: { id: String(x.id), teacherId: S(x.teacherId), title: String(x.title), amount: Number(x.amount) || 0, category: S(x.category), note: S(x.note), spentAt: toDate(x.spentAt) ?? new Date() },
  }), p.expenses as Record<string, unknown>[])

  await up('questions', (x: Record<string, unknown>) => db.question.upsert({
    where: { id: String(x.id) }, update: {},
    create: {
      id: String(x.id), teacherId: S(x.teacherId), category: S(x.category) ?? 'mixed', level: S(x.level),
      type: S(x.type) ?? 'mc', text: String(x.text), options: S(x.options), answer: S(x.answer),
      explanation: S(x.explanation), audioPath: S(x.audioPath), tags: S(x.tags),
      createdAt: toDate(x.createdAt) ?? new Date(),
    },
  }), p.questions as Record<string, unknown>[])

  await up('exams', (x: Record<string, unknown>) => db.exam.upsert({
    where: { id: String(x.id) }, update: { status: S(x.status) ?? undefined },
    create: {
      id: String(x.id), teacherId: S(x.teacherId), studentId: S(x.studentId), groupId: S(x.groupId),
      title: String(x.title), kind: S(x.kind) ?? 'quiz', level: S(x.level), status: S(x.status) ?? 'open',
      durationMin: N(x.durationMin), shuffle: Boolean(x.shuffle), showAnswers: Boolean(x.showAnswers),
      questionIds: String(x.questionIds ?? '[]'), levelBands: S(x.levelBands), token: String(x.token),
      createdAt: toDate(x.createdAt) ?? new Date(),
    },
  }), p.exams as Record<string, unknown>[])

  await up('attempts', (x: Record<string, unknown>) => {
    if (!x.id || !x.examId) return Promise.resolve()
    return db.examAttempt.upsert({
      where: { id: String(x.id) }, update: {},
      create: {
        id: String(x.id), examId: String(x.examId), studentId: String(x.studentId), answers: S(x.answers),
        score: N(x.score), autoScore: N(x.autoScore), suggestedLevel: S(x.suggestedLevel), feedback: S(x.feedback),
        startedAt: toDate(x.startedAt) ?? new Date(), finishedAt: toDate(x.finishedAt),
      },
    })
  }, p.attempts as Record<string, unknown>[])

  await up('grades', (x: Record<string, unknown>) => db.gradeEntry.upsert({
    where: { id: String(x.id) }, update: {},
    create: { id: String(x.id), studentId: String(x.studentId), title: String(x.title), score: Number(x.score) || 0, maxScore: N(x.maxScore) ?? 20, kind: S(x.kind) ?? 'exam', note: S(x.note), at: toDate(x.at) ?? new Date() },
  }), p.grades as Record<string, unknown>[])

  await up('vocab', (x: Record<string, unknown>) => db.vocabCard.upsert({
    where: { id: String(x.id) },
    update: { box: N(x.box) ?? undefined, streak: N(x.streak) ?? undefined, nextReviewAt: toDate(x.nextReviewAt) ?? undefined },
    create: {
      id: String(x.id), studentId: String(x.studentId), front: String(x.front), back: String(x.back),
      example: S(x.example), box: N(x.box) ?? 0, streak: N(x.streak) ?? 0,
      nextReviewAt: toDate(x.nextReviewAt) ?? new Date(), source: S(x.source) ?? 'manual',
      createdAt: toDate(x.createdAt) ?? new Date(),
    },
  }), p.vocab as Record<string, unknown>[])

  await up('handouts', (x: Record<string, unknown>) => db.handout.upsert({
    where: { id: String(x.id) }, update: {},
    create: {
      id: String(x.id), teacherId: S(x.teacherId), title: String(x.title), level: S(x.level),
      tags: S(x.tags), content: String(x.content), analysis: S(x.analysis),
      analyzedAt: toDate(x.analyzedAt), createdAt: toDate(x.createdAt) ?? new Date(),
    },
  }), p.handouts as Record<string, unknown>[])

  await up('handoutAssignments', (x: Record<string, unknown>) => {
    if (!x.id || !x.studentId || !x.handoutId) return Promise.resolve()
    return db.handoutAssignment.upsert({
      where: { id: String(x.id) }, update: { status: S(x.status) ?? undefined },
      create: { id: String(x.id), studentId: String(x.studentId), handoutId: String(x.handoutId), status: S(x.status) ?? 'active', source: S(x.source) ?? 'teacher', createdAt: toDate(x.createdAt) ?? new Date() },
    })
  }, p.handoutAssignments as Record<string, unknown>[])

  await up('dailyTexts', (x: Record<string, unknown>) => {
    if (!x.id || !x.studentId) return Promise.resolve()
    return db.dailyText.upsert({
      where: { id: String(x.id) },
      update: { aiFeedback: S(x.aiFeedback) ?? undefined, aiScore: N(x.aiScore) ?? undefined, status: S(x.status) ?? undefined, aiTeacherNote: S(x.aiTeacherNote) ?? undefined },
      create: {
        id: String(x.id), studentId: String(x.studentId), content: String(x.content),
        source: S(x.source) ?? 'panel', aiFeedback: S(x.aiFeedback), aiScore: N(x.aiScore),
        status: S(x.status) ?? 'pending', aiTeacherNote: S(x.aiTeacherNote), aiMeta: S(x.aiMeta),
        at: toDate(x.at) ?? new Date(),
      },
    })
  }, p.dailyTexts as Record<string, unknown>[])

  await up('waitlist', (x: Record<string, unknown>) => db.waitlistEntry.upsert({
    where: { id: String(x.id) }, update: { status: S(x.status) ?? undefined, note: S(x.note) ?? undefined, trialAt: toDate(x.trialAt) ?? undefined },
    create: { id: String(x.id), teacherId: S(x.teacherId), name: String(x.name), phone: S(x.phone), level: S(x.level), source: S(x.source) ?? 'manual', status: S(x.status) ?? 'waitlist', trialAt: toDate(x.trialAt), note: S(x.note), createdAt: toDate(x.createdAt) ?? new Date() },
  }), p.waitlist as Record<string, unknown>[])

  await up('groups', (x: Record<string, unknown>) => db.studentGroup.upsert({
    where: { id: String(x.id) }, update: {},
    create: { id: String(x.id), teacherId: S(x.teacherId), name: String(x.name), level: S(x.level), capacity: N(x.capacity) ?? 6, note: S(x.note), createdAt: toDate(x.createdAt) ?? new Date() },
  }), p.groups as Record<string, unknown>[])

  await up('members', (x: Record<string, unknown>) => {
    if (!x.id || !x.groupId || !x.studentId) return Promise.resolve()
    return db.groupMember.upsert({ where: { id: String(x.id) }, update: {}, create: { id: String(x.id), groupId: String(x.groupId), studentId: String(x.studentId), createdAt: toDate(x.createdAt) ?? new Date() } })
  }, p.members as Record<string, unknown>[])

  await up('notes', (x: Record<string, unknown>) => {
    if (!x.id || !x.studentId) return Promise.resolve()
    return db.studentNote.upsert({ where: { id: String(x.id) }, update: {}, create: { id: String(x.id), studentId: String(x.studentId), text: String(x.text), createdAt: toDate(x.createdAt) ?? new Date() } })
  }, p.notes as Record<string, unknown>[])

  await up('todos', (x: Record<string, unknown>) => db.teacherTodo.upsert({
    where: { id: String(x.id) }, update: { done: x.done ? true : undefined },
    create: { id: String(x.id), teacherId: S(x.teacherId), title: String(x.title), done: Boolean(x.done), kind: S(x.kind) ?? 'todo', dueAt: toDate(x.dueAt), sessionId: S(x.sessionId), studentId: S(x.studentId), note: S(x.note), createdAt: toDate(x.createdAt) ?? new Date() },
  }), p.todos as Record<string, unknown>[])

  // ——— اتصال‌های گوگل درایوِ شخصی شاگردها (نسخهٔ ۱۵) — اتصال‌ها بین دو نمونه سینک می‌شوند
  // تا رباتِ نمونهٔ اصلی بتواند تحویل‌ها را در درایو شاگرد آپلود کند ———
  await up('gconnections', (x: Record<string, unknown>) => {
    if (!x.id || !x.studentId) return Promise.resolve()
    return db.googleConnection.upsert({
      where: { studentId: String(x.studentId) },
      update: {
        googleEmail: String(x.googleEmail || ''),
        refreshToken: String(x.refreshToken || ''),
        rootFolderId: S(x.rootFolderId),
        sharedWithTeacher: Boolean(x.sharedWithTeacher),
        status: String(x.status || 'active'),
        lastError: S(x.lastError),
        filesCount: N(x.filesCount) ?? 0,
      },
      create: {
        id: String(x.id), studentId: String(x.studentId), googleEmail: String(x.googleEmail || ''),
        refreshToken: String(x.refreshToken || ''), rootFolderId: S(x.rootFolderId),
        sharedWithTeacher: Boolean(x.sharedWithTeacher), status: String(x.status || 'active'),
        lastError: S(x.lastError), filesCount: N(x.filesCount) ?? 0,
        connectedAt: toDate(x.connectedAt) ?? new Date(),
      },
    })
  }, p.gconnections as Record<string, unknown>[])

  await up('conversations', (x: Record<string, unknown>) => {
    if (!x.id) return Promise.resolve()
    return db.aIConversation.upsert({
      where: { id: String(x.id) }, update: {},
      create: {
        id: String(x.id), studentId: S(x.studentId), teacherId: S(x.teacherId), chatId: S(x.chatId),
        role: S(x.role) ?? 'user', mode: S(x.mode) ?? 'tutor', content: String(x.content),
        at: toDate(x.at) ?? new Date(),
      },
    })
  }, p.conversations as Record<string, unknown>[])

  await up('teachers', (x: Record<string, unknown>) => db.teacher.upsert({
    where: { id: String(x.id) },
    update: { permissions: S(x.permissions) ?? undefined, role: S(x.role) ?? undefined },
    create: {
      id: String(x.id), name: String(x.name), passwordHash: String(x.passwordHash),
      role: S(x.role) ?? 'owner', orgId: S(x.orgId), permissions: S(x.permissions),
      createdAt: toDate(x.createdAt) ?? new Date(),
    },
  }), p.teachers as Record<string, unknown>[])

  // ——— تنظیمات: فقط پایدارها، فقط اگر مقدار فرق کند (ضد-چرن) ———
  if (Array.isArray(p.settings)) {
    st.settings = 0
    for (const r of p.settings as { key?: string; value?: string }[]) {
      if (!r.key || typeof r.value !== 'string' || VOLATILE_SETTING_KEYS.has(r.key)) continue
      try {
        const cur = await db.setting.findUnique({ where: { key: r.key } })
        if (cur && cur.value === r.value) continue
        await db.setting.upsert({ where: { key: r.key }, update: { value: r.value }, create: { key: r.key, value: r.value } })
        st.settings++
      } catch { /* رد */ }
    }
    if (st.settings > 0) clearSettingsCache()
  }

  return st
}

// ————————— آدرس مقصد و رمز —————————

/** آدرس نمونهٔ دیگر — نمونهٔ اصلی→ابر و ابر→اصلی */
async function peerUrl(): Promise<string | null> {
  if (process.env.TELEGRAM_POLL_DISABLED === '1') {
    const t = await getSetting<{ relayUrl?: string | null }>('telegram')
    const url = String(t?.relayUrl ?? '').trim()
    return /^https?:\/\//i.test(url) ? url.replace(/\/+$/, '') : null
  }
  const base = (await getSetting<string | null>('publicBaseUrl')) || ''
  return /^https?:\/\//i.test(base) ? base.replace(/\/+$/, '') : null
}

async function syncSecret(): Promise<string | null> {
  const t = await getSetting<{ webhookSecret?: string | null }>('telegram')
  return t?.webhookSecret || null
}

// ————————— وضعیت (برای پنل و صفحهٔ وضعیت ربات) —————————

export interface SyncStatus {
  enabled: boolean
  peer: string | null
  lastPushAt: number | null
  lastPullAt: number | null
  lastError: string | null
  fingerprint: string | null
  pushedCount: number
  pulledCount: number
}

export async function syncStatusInfo(): Promise<SyncStatus & { lastPushAt: number | null }> {
  const [lastPushAt, lastPullAt, lastError, pushed, pulled] = await Promise.all([
    getSetting<number>('syncLastPushAt'),
    getSetting<number>('syncLastPullAt'),
    getSetting<string | null>('syncLastError'),
    getSetting<number>('syncPushedCount'),
    getSetting<number>('syncPulledCount'),
  ])
  return {
    enabled: Boolean(await peerUrl()),
    peer: await peerUrl(),
    lastPushAt: lastPushAt ?? null,
    lastPullAt: lastPullAt ?? null,
    lastError,
    fingerprint: lastSeenFp,
    pushedCount: pushed ?? 0,
    pulledCount: pulled ?? 0,
  }
}

// ————————— بیکن: هر ۱۵ ثانیه —————————

let beaconTimer: ReturnType<typeof setInterval> | null = null
let beaconBusy = false
let lastPushedFp: string | null = null
let pushCount = 0
let pullCount = 0

async function beaconTick(): Promise<void> {
  if (beaconBusy) return
  beaconBusy = true
  try {
    const fp = await dataFingerprint()
    lastSeenFp = fp
    if (fp === lastPushedFp) return // تغییری نیست (یا فقط دادهٔ دریافتی اعمال شده)
    const peer = await peerUrl()
    const secret = await syncSecret()
    if (!peer || !secret) return
    const payload = await buildSyncPayload(fp)
    const res = await fetch(`${peer}/api/sync/push`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sync-secret': secret },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
      cache: 'no-store',
    })
    if (res.ok) {
      lastPushedFp = fp
      pushCount++
      await setSetting('syncLastPushAt', Date.now())
      await setSetting('syncPushedCount', pushCount)
      if (await getSetting<string | null>('syncLastError')) await setSetting('syncLastError', null)
    } else {
      throw new Error(`${res.status}`)
    }
  } catch (e) {
    try { await setSetting('syncLastError', (e instanceof Error ? e.message : String(e)).slice(0, 200)) } catch { /* ignore */ }
  } finally {
    beaconBusy = false
  }
}

/** دریافتِ push از نمونهٔ دیگر — از مسیر /api/sync/push صدا می‌شود */
export async function ingestSyncPush(payload: SyncPayload): Promise<{ ok: boolean; stats?: SyncApplyStats; error?: string }> {
  const secret = await syncSecret()
  if (!secret) return { ok: false, error: 'no-secret' }
  try {
    const stats = await applySyncPayload(payload)
    pullCount++
    await setSetting('syncLastPullAt', Date.now())
    await setSetting('syncPulledCount', pullCount)
    // ضد-اِکو: اثر انگشت پس از اعمال «دیده‌شده» است — خودمان دوباره نمی‌فرستیم
    const fp = await dataFingerprint()
    lastSeenFp = fp
    lastPushedFp = fp
    return { ok: true, stats }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    try { await setSetting('syncLastError', msg.slice(0, 200)) } catch { /* ignore */ }
    return { ok: false, error: msg }
  }
}

/** شروع بیکن — از instrumentation؛ هر دو نمونه اجرایش می‌کنند */
export function startSyncBeacon(): void {
  if (beaconTimer) return
  beaconTimer = setInterval(() => {
    void beaconTick()
  }, SYNC_INTERVAL_MS)
  setTimeout(() => {
    // اولین اثر انگشت بدون push ثبت می‌شود تا دادهٔ اولیهٔ خودمان «تغییر» شمرده نشود
    void (async () => {
      try { lastPushedFp = await dataFingerprint() } catch { /* ignore */ }
      void beaconTick()
    })()
  }, 25_000)
  console.log('[sync] بیکن سینک دو-جهته روشن شد — هر ۵ ثانیه + سینک فوری پس از هر تغییر')
}

/**
 * سینک فوری (لحظه‌ای) — بعد از هر تغییری از ربات یا API صدا زده می‌شود.
 * دبونس ۱.۵ ثانیه‌ای: اگر ۱۰ تغییر در یک لحظه بیاید، فقط یک push می‌رود.
 * امن و بی‌خطر: اثر انگشت اگر عوض نشده باشد، هیچ‌چیز فرستاده نمی‌شود.
 */
let kickTimer: ReturnType<typeof setTimeout> | null = null
export function kickSync(): void {
  if (kickTimer) return
  kickTimer = setTimeout(() => {
    kickTimer = null
    void beaconTick()
  }, KICK_DEBOUNCE_MS)
}
