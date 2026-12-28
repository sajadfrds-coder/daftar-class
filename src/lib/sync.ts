import { db } from '@/lib/db'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { getSetting, setSetting, clearSettingsCache } from '@/lib/settings'
import { DEFAULT_PUBLIC_BASE_URL } from '@/lib/public-url'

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
// شمارنده‌های push/pull هم فرّارند: خودِ بیکن بعد از هر ارسال مقدارشان را
// عوض می‌کند؛ اگر در اثر انگشت بیایند، هر push اثر انگشتِ تازه می‌سازد و
// بیکن هر ۵ ثانیه کل دیتابیس را بی‌نهایت دوباره push می‌کند (حلقهٔ بی‌پایان).
const VOLATILE_SETTING_KEYS = new Set([
  'telegram', 'telegramSeenChats', 'syncLastPushFp', 'syncLastPushAt', 'syncLastPullAt',
  'syncLastError', 'syncPeerNote', 'autoBackupLastAt', 'autoBackupLastInfo',
  // دور ۱: شناسهٔ یکتای هر نمونه — هرگز سینک نمی‌شود وگرنه هر دو یکسان می‌شدند و sync می‌مرد
  'instanceId',
  'lastWeeklyParentReportAt', 'lastWeeklyChartAt', 'lastWeeklyPlaylistAt',
  'lastBirthdayDay', 'lastStreakGuardDay', 'botPinHash', 'aiParentReportWeek',
  'teacherReplyTarget', 'lastMaintenanceAt', 'seeded', 'lastDriveHealthAt',
  'syncPushedCount', 'syncPulledCount',
  // دور ۱۳ — دو پرچم جاافتاده از نسخهٔ ۲۵/۶: تمام پرچم‌های «یک‌بار در روز/هفته»
  // فرّارند (lastBirthdayDay و aiParentReportWeek و...) اما این دو یاد رفته
  // بودند. سینکِ تنظیمات کورکورانه «آخرین پوش برنده» است (بدون LWW) — پس هر
  // پوش ابر با مقدار کهنه، پرچمِ تازهِ سندباکس را برمی‌گرداند و پاس بعدی
  // نگهداری دوباره همان کار روزانه را تولید می‌کرد (شاهد: بروفینگ صبحِ
  // ۲۰۲۶-۱۲-۱۲ چهار بار در ۱۱ دقیقه ساخته شد و ۳ نسخه به گوشی استاد رفت).
  'morningBriefDay', 'aiTeacherDigestWeek',
  // دور ۸۳ — «مسیرِ ربات و لینک‌های شاگرد» هرگز سینک نمی‌شود:
  // publicBaseUrl همان آدرسی است که وب‌هوک تلگرام و لینک‌های عمومی از رویش
  // ساخته می‌شوند و مالِ «این» دیپلوی است. شاهد حادثهٔ ۲۰۲۶-۱۲-۲۹: یک نمونهٔ
  // ابریِ کهنه با بیلد قدیمی (کپی seed) این کلید را با دامنهٔ مردهٔ خودش
  // بازنویسی کرد؛ وب‌هوک به آن نمونه رفت و خیلی از مسیرهای ربات «پیدا نشد»
  // شدند. مقدار این کلید مالکیتِ محلی دارد — مثل instanceId فرّار است.
  'publicBaseUrl',
])

/** برای تست‌ها و ابزارها: آیا این کلید تنظیم فرّار (غیرقابل سینک) است؟ */
export function isVolatileSettingKey(key: string): boolean {
  return VOLATILE_SETTING_KEYS.has(key)
}

const toDate = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}
const S = (v: unknown): string | null => (v == null ? null : String(v))
const N = (v: unknown): number | null => (v == null ? null : Number(v) || 0)
// دور ۴۸ — کلمپ متنِ آزاد در apply سینک: پنل سقف کاراکتر دارد (دور ۴۴ upstream)
// ولی این مسیر مستقیماً ردیفِ peer را می‌نویسد؛ ردیفِ چند-مگابایتی هم DB را
// باد می‌کند هم می‌تواند از syncMaxBodyBytes بزرگ‌تر شود و chunk سینک برای
// همیشه گیر کند — با سقف‌های سخاوتمندانه فقط ردیف‌های غیرمنطقی بریده می‌شوند
const T = (v: unknown, max: number): string | null => {
  const s = S(v)
  return s !== null && s.length > max ? s.slice(0, max) : s
}

// ——— دور ۱: شناسهٔ یکتای نمونه — خود-پوشی (hairpin) بی‌اثر می‌شود ———
// وقتی publicBaseUrl به همین نمونه برگردد، بیکن کل دیتابیس را به خودش می‌فرستاد؛
// گیرندهٔ همسانی (instanceId یکسان) payload را رد می‌کند و اعمال نمی‌شود.
let cachedInstanceId: string | null = null
async function getInstanceId(): Promise<string> {
  if (cachedInstanceId) return cachedInstanceId
  try {
    const cur = await getSetting<string>('instanceId')
    if (cur) { cachedInstanceId = cur; return cur }
    const id = `inst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
    await setSetting('instanceId', id)
    cachedInstanceId = id
    return id
  } catch {
    // دیتابیس لحظه‌ای جواب نداد — مقدار فرّار برای این پروسه
    cachedInstanceId = `inst_volatile_${Math.random().toString(36).slice(2, 10)}`
    return cachedInstanceId
  }
}

// ————————— اثر انگشت داده —————————

let lastSeenFp: string | null = null

async function counts(): Promise<string> {
  // دور ۳۴ (مرحلهٔ ۲۶ باقیمانده) — قبلاً ۳۰ prisma.count() پشت‌سرهم؛ حالا یک
  // SELECT واحد با زیرکوئری‌های اسکالر. پنجرهٔ ۶۰ روزه برای سه جدول AI/Hist
  // مثل قبل حفظ شده (مرحلهٔ ۱۷) — وگرنه fp هرگز برابر نمی‌شد.
  const win = new Date(Date.now() - 60 * 24 * 3600_000)
  const tables = [
    'Student', 'Session', 'Task', 'TaskItem',
    'Submission', 'TaskAttachment', 'TaskTemplate', 'TaskEdit',
    'Payment', 'Package', 'Expense', 'Question',
    'Exam', 'ExamAttempt', 'GradeEntry', 'VocabCard',
    'Handout', 'HandoutAssignment', 'DailyText', 'WaitlistEntry',
    'StudentGroup', 'GroupMember', 'StudentNote', 'TeacherTodo',
    'Teacher', 'GoogleConnection', 'Ticket', 'ChatMessage',
    // دور ۴۰ — نظرسنجی‌ها هم در بیکن شمارش می‌شوند (واگرایی دیده شود)
    'CourseSurvey',
  ]
  const selects = tables.map((t) => `(SELECT COUNT(*) FROM "${t}") AS c${t}`)
  selects.push(`(SELECT COUNT(*) FROM "AIConversation" WHERE "at" >= '${win.toISOString()}') AS cAIConversation`)
  selects.push(`(SELECT COUNT(*) FROM "AIJob" WHERE "at" >= '${win.toISOString()}') AS cAIJob`)
  selects.push(`(SELECT COUNT(*) FROM "SubmissionHistory" WHERE "createdAt" >= '${win.toISOString()}') AS cSubmissionHistory`)
  try {
    const rows = await db.$queryRawUnsafe<Record<string, bigint | number | null>[]>(
      `SELECT ${selects.join(', ')}`
    )
    const r = rows[0] ?? {}
    return [
      r.cStudent, r.cSession, r.cTask, r.cTaskItem,
      r.cSubmission, r.cTaskAttachment, r.cTaskTemplate, r.cTaskEdit,
      r.cPayment, r.cPackage, r.cExpense, r.cQuestion,
      r.cExam, r.cExamAttempt, r.cGradeEntry, r.cVocabCard,
      r.cHandout, r.cHandoutAssignment, r.cDailyText, r.cWaitlistEntry,
      r.cStudentGroup, r.cGroupMember, r.cStudentNote, r.cTeacherTodo,
      r.cAIConversation, r.cAIJob, r.cSubmissionHistory, r.cTeacher, r.cGoogleConnection, r.cTicket,
      r.cCourseSurvey,
    ].map((x) => String(x ?? '')).join(',')
  } catch {
    // اسکیمای قدیمی بدون یکی از جدول‌ها — برگشت به شمارش تکی (هرگز نمیرد)
    const [
      students, sessions, tasks, items, submissions, attachments, templates, edits,
      payments, packages, expenses, questions, exams, attempts, grades, vocab,
      handouts, handoutAssignments, dailyTexts, waitlist, groups, members, notes, todos,
      conversations, aiJobs, subHistory, teachers, gconnections, tickets,
      surveys,
    ] = await Promise.all([
      db.student.count(), db.session.count(), db.task.count(), db.taskItem.count(),
      db.submission.count(), db.taskAttachment.count(), db.taskTemplate.count(), db.taskEdit.count(),
      db.payment.count(), db.package.count(), db.expense.count(), db.question.count(),
      db.exam.count(), db.examAttempt.count(), db.gradeEntry.count(), db.vocabCard.count(),
      db.handout.count(), db.handoutAssignment.count(), db.dailyText.count(), db.waitlistEntry.count(),
      db.studentGroup.count(), db.groupMember.count(), db.studentNote.count(), db.teacherTodo.count(),
      db.aIConversation.count({ where: { at: { gte: win } } }),
      db.aIJob.count({ where: { at: { gte: win } } }),
      db.submissionHistory.count({ where: { createdAt: { gte: win } } }),
      db.teacher.count(), db.googleConnection.count(),
      db.ticket.count(),
      db.courseSurvey.count(),
    ])
    return [students, sessions, tasks, items, submissions, attachments, templates, edits,
      payments, packages, expenses, questions, exams, attempts, grades, vocab,
      handouts, handoutAssignments, dailyTexts, waitlist, groups, members, notes, todos,
      conversations, aiJobs, subHistory, teachers, gconnections, tickets, surveys].join(',')
  }
}

// ————————— جمعِ وضعیتِ تغییرپذیر هر جدول ($queryRaw) —————————
// مکملِ فهرست upd: بالا — جدول‌هایی که آن فهرست نمی‌گیرد (Exam، Package، Expense،
// Handout، Resource، GoogleConnection، ScheduledMessage، SessionFeedback، جدول‌های
// بدون updatedAt مثل Teacher/StudentGroup/TaskTemplate) + چک‌سامِ ستون‌هایِ
// تغییرپذیر (وضعیت‌ها، تیک‌ها، مبلغ‌ها، نمره‌ها) که تغییرِ هم‌میلی‌ثانیه‌ای و
// نوشتنِ raw را هم می‌بیند. هر کوئری در try/catch است تا ستون/جدولِ نبودِ نسخهٔ
// مقابل، بیکن را نبُرد — آن جدول فقط با شمارش پوشش می‌شود.
const FP_TABLES: { table: string; agg: string }[] = [
  { table: 'Session', agg: `COALESCE(SUM(CASE status WHEN 'canceled' THEN 3 WHEN 'makeup' THEN 2 WHEN 'held' THEN 1 ELSE 0 END),0) AS s1, COALESCE(SUM(CASE WHEN billable THEN 1 ELSE 0 END),0) AS s2, COALESCE(SUM(LENGTH(COALESCE(topics,''))+LENGTH(COALESCE(notes,''))+LENGTH(COALESCE(confirmNote,''))),0) AS s3, COALESCE(SUM(CASE WHEN confirmStatus IS NOT NULL THEN 1 ELSE 0 END),0) AS s4, COALESCE(SUM(COALESCE(lateMin,0)+LENGTH(COALESCE(attendance,''))+LENGTH(COALESCE(attendanceNote,''))+LENGTH(COALESCE(substituteName,''))),0) AS s5, COALESCE(SUM(CASE WHEN makeupForId IS NOT NULL THEN 1 ELSE 0 END),0) AS s6` },
  { table: 'Task', agg: `COALESCE(SUM(CASE status WHEN 'checked' THEN 3 WHEN 'submitted' THEN 2 WHEN 'pending' THEN 1 ELSE 0 END),0) AS s1, COALESCE(SUM(COALESCE(timeSpentMin,0)),0) AS s2, COALESCE(SUM(COALESCE(reminderCount,0)),0) AS s3, COALESCE(SUM(LENGTH(COALESCE(title,''))),0) AS s4, COALESCE(SUM(CASE WHEN extStatus IS NOT NULL THEN 1 ELSE 0 END),0) AS s5, COALESCE(SUM(CASE WHEN timerStartedAt IS NOT NULL THEN 1 ELSE 0 END),0) AS s6` },
  { table: 'TaskItem', agg: `COALESCE(SUM(CASE WHEN done THEN 1 ELSE 0 END),0) AS s1, COALESCE(SUM(COALESCE(confidence,0)),0) AS s2, COALESCE(SUM(COALESCE(difficulty,0)),0) AS s3, COALESCE(SUM(LENGTH(COALESCE(text,''))),0) AS s4` },
  { table: 'GradeEntry', agg: `COALESCE(SUM(score),0) AS s1, COALESCE(SUM(maxScore),0) AS s2, COALESCE(SUM(LENGTH(COALESCE(title,''))+LENGTH(COALESCE(note,''))),0) AS s3` },
  { table: 'Payment', agg: `COALESCE(SUM(amount),0) AS s1, COALESCE(SUM(CASE status WHEN 'approved' THEN 3 WHEN 'pending' THEN 2 WHEN 'rejected' THEN 1 ELSE 0 END),0) AS s2, COALESCE(SUM(LENGTH(COALESCE(note,''))+LENGTH(COALESCE(method,''))),0) AS s3, COALESCE(SUM(CASE WHEN dueAt IS NOT NULL THEN 1 ELSE 0 END),0) AS s4` },
  { table: 'Expense', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(amount),0) AS s1, COALESCE(SUM(LENGTH(COALESCE(title,''))+LENGTH(COALESCE(note,''))+LENGTH(COALESCE(category,''))),0) AS s2` },
  { table: 'Student', agg: `COALESCE(SUM(xp),0) AS s1, COALESCE(SUM(CASE status WHEN 'active' THEN 3 WHEN 'paused' THEN 2 WHEN 'finished' THEN 1 ELSE 0 END),0) AS s2, COALESCE(SUM(CASE WHEN archived THEN 1 ELSE 0 END),0) AS s3, COALESCE(SUM(LENGTH(COALESCE(name,''))+LENGTH(COALESCE(level,''))+LENGTH(COALESCE(notes,''))+LENGTH(COALESCE(email,''))+LENGTH(COALESCE(parentEmail,''))+LENGTH(COALESCE(birthday,''))+LENGTH(COALESCE(photoPath,''))+LENGTH(COALESCE(badges,''))),0) AS s4, COALESCE(SUM(CASE WHEN permissions IS NOT NULL THEN 1 ELSE 0 END),0) AS s5` },
  { table: 'Package', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(COALESCE(usedCount,0)),0) AS s1, COALESCE(SUM(CASE status WHEN 'active' THEN 3 WHEN 'finished' THEN 2 WHEN 'expired' THEN 1 ELSE 0 END),0) AS s2, COALESCE(SUM(LENGTH(COALESCE(usedSessionIds,''))+LENGTH(COALESCE(note,''))),0) AS s3` },
  { table: 'Question', agg: `COALESCE(SUM(LENGTH(COALESCE(text,''))+LENGTH(COALESCE(options,''))+LENGTH(COALESCE(answer,''))+LENGTH(COALESCE(explanation,''))+LENGTH(COALESCE(tags,''))),0) AS s1` },
  { table: 'Exam', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(CASE status WHEN 'open' THEN 3 WHEN 'draft' THEN 2 WHEN 'closed' THEN 1 ELSE 0 END),0) AS s1, COALESCE(SUM(LENGTH(COALESCE(title,''))+LENGTH(COALESCE(questionIds,''))+LENGTH(COALESCE(levelBands,''))),0) AS s2` },
  { table: 'ExamAttempt', agg: `COALESCE(SUM(COALESCE(score,0)+COALESCE(autoScore,0)),0) AS s1, COALESCE(SUM(LENGTH(COALESCE(answers,''))+LENGTH(COALESCE(feedback,''))+LENGTH(COALESCE(suggestedLevel,''))),0) AS s2, COALESCE(SUM(CASE WHEN finishedAt IS NOT NULL THEN 1 ELSE 0 END),0) AS s3` },
  { table: 'VocabCard', agg: `COALESCE(SUM(COALESCE(box,0)+COALESCE(streak,0)),0) AS s1, COALESCE(SUM(COALESCE(nextReviewAt,0) % 1000000007),0) AS s2` },
  { table: 'Handout', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(LENGTH(COALESCE(title,''))+LENGTH(COALESCE(content,''))+LENGTH(COALESCE(tags,''))+LENGTH(COALESCE(analysis,''))),0) AS s1, COALESCE(SUM(CASE WHEN analyzedAt IS NOT NULL THEN 1 ELSE 0 END),0) AS s2` },
  { table: 'HandoutAssignment', agg: `COALESCE(SUM(CASE status WHEN 'active' THEN 2 WHEN 'blocked' THEN 1 ELSE 0 END),0) AS s1` },
  { table: 'DailyText', agg: `COALESCE(SUM(COALESCE(aiScore,0)),0) AS s1, COALESCE(SUM(LENGTH(COALESCE(aiFeedback,''))+LENGTH(COALESCE(aiTeacherNote,''))+LENGTH(COALESCE(aiMeta,''))),0) AS s2, COALESCE(SUM(CASE status WHEN 'feedbacked' THEN 3 WHEN 'pending_approval' THEN 2 WHEN 'error' THEN 1 ELSE 0 END),0) AS s3` },
  { table: 'WaitlistEntry', agg: `COALESCE(SUM(LENGTH(COALESCE(status,''))+LENGTH(COALESCE(note,''))+LENGTH(COALESCE(phone,''))),0) AS s1, COALESCE(SUM(CASE WHEN trialAt IS NOT NULL THEN 1 ELSE 0 END),0) AS s2` },
  { table: 'TeacherTodo', agg: `COALESCE(SUM(CASE WHEN done THEN 1 ELSE 0 END),0) AS s1, COALESCE(SUM(LENGTH(COALESCE(title,''))+LENGTH(COALESCE(note,''))),0) AS s2` },
  { table: 'Resource', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(LENGTH(COALESCE(title,''))+LENGTH(COALESCE(description,''))+LENGTH(COALESCE(tags,''))+LENGTH(COALESCE(fileName,''))+LENGTH(COALESCE(filePath,''))),0) AS s1, COALESCE(SUM(COALESCE(sizeBytes,0)),0) AS s2` },
  { table: 'GoogleConnection', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(COALESCE(filesCount,0)),0) AS s1, COALESCE(SUM(CASE WHEN sharedWithTeacher THEN 1 ELSE 0 END),0) AS s2, COALESCE(SUM(LENGTH(COALESCE(status,''))+LENGTH(COALESCE(lastError,''))+LENGTH(COALESCE(rootFolderId,''))),0) AS s3` },
  { table: 'ScheduledMessage', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(LENGTH(COALESCE(subject,''))+LENGTH(COALESCE(text,''))+LENGTH(COALESCE(target,''))),0) AS s1, COALESCE(SUM(COALESCE(sentCount,0)),0) AS s2, COALESCE(SUM(CASE WHEN sentAt IS NOT NULL THEN 1 ELSE 0 END),0) AS s3` },
  { table: 'SessionFeedback', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(COALESCE(rating,0)),0) AS s1, COALESCE(SUM(LENGTH(COALESCE(comment,''))),0) AS s2` },
  // بدون updatedAt در اسکیما — چک‌سامِ ستون‌ها کافی است
  { table: 'Teacher', agg: `COALESCE(SUM(LENGTH(COALESCE(name,''))+LENGTH(COALESCE(role,''))+LENGTH(COALESCE(permissions,''))+LENGTH(COALESCE(passwordHash,''))+LENGTH(COALESCE(orgId,''))),0) AS s1` },
  { table: 'StudentGroup', agg: `COALESCE(SUM(LENGTH(COALESCE(name,''))+LENGTH(COALESCE(level,''))+LENGTH(COALESCE(note,''))+COALESCE(capacity,0)),0) AS s1` },
  { table: 'TaskTemplate', agg: `COALESCE(SUM(LENGTH(COALESCE(name,''))+LENGTH(COALESCE(items,''))),0) AS s1` },
  // آپدیت بزرگ — وضعیتِ تغییرپذیر تیکت در اثر انگشت سینک
  { table: 'Ticket', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(CASE status WHEN 'answered' THEN 3 WHEN 'closed' THEN 2 WHEN 'open' THEN 1 ELSE 0 END),0) AS s1, COALESCE(SUM(LENGTH(COALESCE(reply,''))+LENGTH(COALESCE(message,''))),0) AS s2, COALESCE(SUM(COALESCE(repliedAt,0) % 1000000007),0) AS s3` },
  // دور ۳۶ — چت v2: بدون این، بیکن ۵ثانیه‌ای با آمدن پیام جدید نمی‌جنبد و
  // نمونهٔ مقابل با تأخیر نامحدود از گفتگو عقب می‌ماند (شمارشِ fp آن را می‌بیند
  // اما بیکنِ قوی‌تر mu/SUMها را می‌خواهد تا تغییرِ delivered/read بی‌شمارد بمانَد).
  { table: 'ChatMessage', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(CASE WHEN readByTeacher THEN 1 ELSE 0 END),0) AS s1, COALESCE(SUM(CASE WHEN readByStudent THEN 1 ELSE 0 END),0) AS s2, COALESCE(SUM(LENGTH(COALESCE(body,''))+LENGTH(COALESCE(kind,''))+LENGTH(COALESCE(fileName,''))),0) AS s3` },
  // دور ۴۱ — نظرسنجی‌ها: پاسخِ شاگرد (rating/comment/answeredAt) «تعداد» را عوض
  // نمی‌کند — ردیف از قبل با ثبت‌نام ساخته شده. بدون این در چک‌سامِ وضعیتِ
  // تغییرپذیر، fp تغییر نمی‌کرد و بیکن هرگز پاسخ را به نمونهٔ پنل نمی‌فرستاد
  // (ادامهٔ حفرهٔ دور ۴۰ — سینکِ نظرسنجی بدون پوششِ وضعیتِ تغییرپذیر ناقص بود).
  { table: 'CourseSurvey', agg: `MAX(updatedAt) AS mu, COALESCE(SUM(CASE WHEN answeredAt IS NOT NULL THEN 1 ELSE 0 END),0) AS s1, COALESCE(SUM(COALESCE(rating,0)),0) AS s2, COALESCE(SUM(LENGTH(COALESCE(comment,''))),0) AS s3` },
]

/** جمعِ وضعیتِ تغییرپذیرِ همهٔ جدول‌ها — رشتهٔ کوتاهی که با هر UPDATE عوض می‌شود */
async function mutableState(): Promise<string> {
  // دور ۳۴ (مرحلهٔ ۲۶ باقیمانده) — قبلاً ۲۳ کوئری raw پشت‌سرهم (هر ۵ ثانیه!).
  // حالا یک UNION ALL واحد؛ اگر ستونی در این اسکیما نبود، کل عبارت می‌میرد و
  // مسیر جایگزینِ فقط-شمارش در try بیرونی همان خروجی قبلی را می‌دهد.
  const out: string[] = []
  try {
    // دور ۳۵ — SQLite به UNION ALL شکل ستونی یکسان نیاز دارد؛ جدول‌های کم‌ستون
    // با NULL جای‌گذار هم‌شکل می‌شوند (NULL در خوانندهٔ پایین با ?? '-' همان '-' است).
    const parts = FP_TABLES.map(({ table, agg }) => {
      const mu = agg.includes('AS mu') ? 'MAX(' + (table === 'Teacher' ? 'createdAt' : 'updatedAt') + ') AS mu' : 'NULL AS mu'
      const aggBody = agg.replace(/^MAX\([^)]*\) AS mu,\s*/, '')
      const pad: string[] = []
      for (let i = 1; i <= 6; i++) {
        pad.push(aggBody.includes(`AS s${i}`) ? '' : `NULL AS s${i}`)
      }
      const pads = pad.filter(Boolean).join(', ')
      const joined = [aggBody, pads].filter(Boolean).join(', ')
      return `SELECT '${table}' AS t, COUNT(*) AS c, ${mu}, ${joined} FROM "${table}"`
    })
    const rows = await db.$queryRawUnsafe<Record<string, string | bigint | number | null>[]>(
      parts.join(' UNION ALL ')
    )
    const byT = new Map(rows.map((r) => [String(r.t), r]))
    for (const { table } of FP_TABLES) {
      const r = byT.get(table) ?? {}
      out.push(`${table}:${String(r.c ?? '')}/${String(r.mu ?? '-')}/${String(r.s1 ?? '-')}/${String(r.s2 ?? '-')}/${String(r.s3 ?? '-')}/${String(r.s4 ?? '-')}/${String(r.s5 ?? '-')}/${String(r.s6 ?? '-')}`)
    }
  } catch {
    // ستونی در اسکیمای این نمونه نیست — فقط شمارش، تکی و مقاوم (رفتار قبلی)
    for (const { table } of FP_TABLES) {
      try {
        const rows = await db.$queryRawUnsafe<Record<string, bigint | number | null>[]>(
          `SELECT COUNT(*) AS c FROM "${table}"`
        )
        out.push(`${table}:${String(rows[0]?.c ?? '')}`)
      } catch { /* جدول نیست — رد */ }
    }
  }
  return out.join('|')
}

/** اثر انگشت: تعداد رکوردها + hash تنظیمات پایدار + آخرین تغییر هر جدولِ داغ + جمعِ وضعیتِ تغییرپذیر — دور ۱:
 *  رویداد اصلی «ویرایش» (نمره‌دادن، تعویض مهلت، تیک چک‌لیست، …) تعداد را عوض
 *  نمی‌کند؛ ستون updatedAt (دور ۱) حالا آن را در MAX(updatedAt) هر جدول نشان می‌دهد. */
export async function dataFingerprint(): Promise<string> {
  // دور ۳۴ (مرحلهٔ ۲۶ باقیمانده) — قبلاً ۲۰ findFirst جدا در Promise.all؛
  // حالا یک SELECT واحد با MAXها (خواندن ابرگرید SQLite یک‌بار به‌جای ۲۰ بار).
  // ترتیب ستون‌ها با destructuring پایین یکی است.
  const win = new Date(Date.now() - 60 * 24 * 3600_000)
  const [c, mut, settingsRows, maxRows] = await Promise.all([
    counts(),
    mutableState(),
    db.setting.findMany({ where: { key: { notIn: Array.from(VOLATILE_SETTING_KEYS) } }, select: { key: true, value: true } }),
    (async () => {
      try {
        return await db.$queryRawUnsafe<Record<string, string | null>[]>(`
          SELECT
            (SELECT MAX("createdAt") FROM "Task") AS lastTask,
            (SELECT MAX("submittedAt") FROM "Submission") AS lastSub,
            (SELECT MAX("at") FROM "DailyText") AS lastDaily,
            (SELECT MAX("at") FROM "AIConversation" WHERE "at" >= '${win.toISOString()}') AS lastConv,
            (SELECT MAX("paidAt") FROM "Payment") AS lastPay,
            (SELECT MAX("updatedAt") FROM "Student") AS updStudent,
            (SELECT MAX("updatedAt") FROM "Session") AS updSession,
            (SELECT MAX("updatedAt") FROM "Task") AS updTask,
            (SELECT MAX("updatedAt") FROM "TaskItem") AS updItem,
            (SELECT MAX("updatedAt") FROM "Submission") AS updSub,
            (SELECT MAX("updatedAt") FROM "Payment") AS updPay,
            (SELECT MAX("updatedAt") FROM "DailyText") AS updDaily,
            (SELECT MAX("updatedAt") FROM "VocabCard") AS updVocab,
            (SELECT MAX("updatedAt") FROM "GradeEntry") AS updGrade,
            (SELECT MAX("updatedAt") FROM "TeacherTodo") AS updTodo,
            (SELECT MAX("updatedAt") FROM "ExamAttempt") AS updAttempt,
            (SELECT MAX("updatedAt") FROM "HandoutAssignment") AS updHandAsg,
            (SELECT MAX("updatedAt") FROM "Question") AS updQuestion
        `)
      } catch {
        // ستونی نیست (اسکیمای قدیمی) — خروجی خالی؛ فقط شمارش‌ها fp را نگه می‌دارد
        return [{} as Record<string, string | null>]
      }
    })(),
  ])
  // merge دور ۳۴ — driver SQLite مقدار MAX(date) را گاهی BigInt برمی‌گرداند؛
  // new Date(bigint) در Bun/Node TypeError «Conversion from BigInt» می‌دهد و کل
  // dataFingerprint (و بیکنِ هر ۵ ثانیه) می‌مُرد. با بهNumber اول تبدیل می‌شود.
  const d = (v: unknown): Date | null => {
    if (v == null || v === '') return null
    const n = typeof v === 'bigint' ? Number(v) : v
    const dt = new Date(n as string | number | Date)
    return isNaN(dt.getTime()) ? null : dt
  }
  const m = maxRows[0] ?? {}
  const lastTask = { createdAt: d(m.lastTask) }
  const lastSub = { submittedAt: d(m.lastSub) }
  const lastDaily = { at: d(m.lastDaily) }
  const lastConv = { at: d(m.lastConv) }
  const lastPay = { paidAt: d(m.lastPay) }
  const updStudent = { updatedAt: d(m.updStudent) }
  const updSession = { updatedAt: d(m.updSession) }
  const updTask = { updatedAt: d(m.updTask) }
  const updItem = { updatedAt: d(m.updItem) }
  const updSub = { updatedAt: d(m.updSub) }
  const updPay = { updatedAt: d(m.updPay) }
  const updDaily = { updatedAt: d(m.updDaily) }
  const updVocab = { updatedAt: d(m.updVocab) }
  const updGrade = { updatedAt: d(m.updGrade) }
  const updTodo = { updatedAt: d(m.updTodo) }
  const updAttempt = { updatedAt: d(m.updAttempt) }
  const updHandAsg = { updatedAt: d(m.updHandAsg) }
  const updQuestion = { updatedAt: d(m.updQuestion) }
  // دور ۱: هش کامل مقدار (قبلاً فقط ۲۴ بایت اول برداشته می‌شد — تغییرهای عمیق گم می‌شد)
  const settingsHash = settingsRows
    .map((r) => `${r.key}=${r.value.length}:${createHash('sha1').update(r.value).digest('hex')}`)
    .sort()
    .join('|')
  const upd = [updStudent, updSession, updTask, updItem, updSub, updPay, updDaily, updVocab, updGrade, updTodo, updAttempt, updHandAsg, updQuestion]
    .map((x) => x?.updatedAt?.toISOString() ?? '').join(',')
  return `${c}|mut:${mut}|${lastTask?.createdAt?.toISOString() ?? ''}|${lastSub?.submittedAt?.toISOString() ?? ''}|${lastDaily?.at?.toISOString() ?? ''}|${lastConv?.at?.toISOString() ?? ''}|${lastPay?.paidAt?.toISOString() ?? ''}|upd:${upd}|${createHash('sha1').update(settingsHash).digest('hex')}`
}

// ————————— ساخت اسنپ‌شات —————————

export interface SyncPayload {
  /** دور ۳۲ (مرحلهٔ ۱۸): باز شد به بازهٔ عددی تا بالا‌بردن نسخهٔ فرستنده، گیرنده را نشکند */
  v: number
  from: string
  /** دور ۱: شناسهٔ فرستنده — گیرندهٔ همسانی (خود-پوشی) اعمال نمی‌کند */
  fromId?: string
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
  // مرحلهٔ ۱۷ ممیزی — تاریخچهٔ تحویل مجدد + کارهای AI (هر دو append-only)
  subHistory?: unknown[]
  aiJobs?: unknown[]
  // مرحلهٔ ۱۸ ممیزی — payloadهای chunkشده: در chunkهای میانی false؛
  // غایب یا true یعنی chunk آخر (پayload کامل قدیمی هم آخر حساب می‌شود)
  chunkFinal?: boolean
  tickets?: unknown[]
  teachers?: unknown[]
  gconnections?: unknown[]
  sfeedbacks?: unknown[]
  resources?: unknown[]
  scheduled?: unknown[]
  chatMsgs?: unknown[]
  // دور ۴۰ — نظرسنجی‌های ثبت‌نام دوره (قابلیت دور ۳۸/۴۱): ربات روی نمونهٔ ابر
  // پاسخ‌ها را ثبت می‌کند؛ بدون این فیلد گزارش نظرسنجی روی نمونهٔ مقابل همیشه
  // خالی می‌ماند (همان الگوی tickets — قابلیتِ متولدشده بیرون از مسیر سینک)
  surveys?: unknown[]
  settings?: { key: string; value: string }[]
  /** دور ۳ — سنگ‌مزارها: حذف‌های واقعی بین دو نمونه می‌پیچند */
  tombs?: { table: string; refId: string; deletedAt?: string }[]
}

export async function buildSyncPayload(fp: string): Promise<SyncPayload> {
  const since = new Date(Date.now() - 60 * 24 * 3600_000) // گفتگوها فقط ۶۰ روز اخیر
  const [
    students, sessions, tasks, items, submissions, attachments, templates, edits,
    payments, packages, expenses, questions, exams, attempts, grades, vocab,
    handouts, handoutAssignments, dailyTexts, waitlist, groups, members, notes, todos,
    conversations, teachers, gconnections, settingsRows,
    sfeedbacks, resources, scheduled, tickets, subHistory, aiJobs, chatMsgs,
    surveys,
  ] = await Promise.all([
    db.student.findMany(),
    db.session.findMany(),
    db.task.findMany(),
    db.taskItem.findMany(),
    db.submission.findMany(),
    db.taskAttachment.findMany(),
    db.taskTemplate.findMany(),
    // فاز ۲ (۱۶) — TaskEdit با هر ویرایش/تحویل بی‌وقفه بزرگ می‌شود و payload سینک
    // را بی‌سقف می‌کرد؛ ۴۰۰۰ رکوردِ تازه‌تر کافی است (قدیمی‌ها فقط تاریخچه‌اند —
    // برخلاف دادهٔ معنایی مثل جلسه/نمره که سقف‌زدنشان هم‌گرایی سینک را می‌شکند)
    db.taskEdit.findMany({ orderBy: { at: 'desc' }, take: 4000 }),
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
    db.sessionFeedback.findMany(),
    db.resource.findMany(),
    db.scheduledMessage.findMany(),
    // آپدیت بزرگ — تیکت‌ها هم سینک می‌شوند (پاسخ استاد بین دو نمونه گم می‌شد)
    db.ticket.findMany({ where: { createdAt: { gte: new Date(Date.now() - 180 * 24 * 3600_000) } } }),
    // مرحلهٔ ۱۷ ممیزی — تاریخچهٔ تحویل مجدد هر دو نمونه (append-only؛ پنجرهٔ ۶۰ روز)
    db.submissionHistory.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 1000 }),
    // کارهای AI — insert-only؛ پنجرهٔ ۶۰ روز تا payload بی‌سقف نشود
    db.aIJob.findMany({ where: { at: { gte: since } }, orderBy: { at: 'desc' }, take: 500 }),
    // دور ۳۵ — گفتگوی استاد↔شاگرد: پنجرهٔ ۶۰ روزه مثل بقیهٔ گفتگوها
    db.chatMessage.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 4000 }),
    // دور ۴۰ — نظرسنجی‌های ثبت‌نام دوره: جدول کوچک است، اسکن کامل — پاسخ‌ها
    // روی نمونهٔ ربات (ابر) ثبت می‌شوند و باید به نمونهٔ پنل هم برسند
    db.courseSurvey.findMany(),
  ])
  const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v, (_, val) => (val instanceof Date ? val.toISOString() : val)))
  return {
    v: 15,
    from: process.env.TELEGRAM_POLL_DISABLED === '1' ? 'cloud' : 'main',
    fromId: await getInstanceId(),
    fp,
    students: json(students),
    // دور ۴ — دفاع فرستنده برای همهٔ فرزندان: هیچ رکورد بی‌والدی به نمونهٔ
    // مقابل نمی‌رود. (نمونهٔ ابر هنوز رکوردهای پیش-FK دارد؛ هر پوش ۷۶+ خطای
    // prisma:error روی taskEdit می‌ریخت.)
    sessions: (() => { const ids = new Set(students.map((s) => s.id)); return json(sessions.filter((x) => ids.has(x.studentId))) })(),
    tasks: (() => { const ids = new Set(students.map((s) => s.id)); return json(tasks.filter((x) => ids.has(x.studentId))) })(),
    // دور ۲ — دفاع: آیتمِ بی‌والد (Task حذف‌شده) هرگز فرستاده نمی‌شود؛
    // قبلاً ۱۰۸ خطای FK در هر پوش در لاگِ نمونهٔ مقابل می‌ریخت.
    items: (() => { const ids = new Set(tasks.map((t) => t.id)); return json(items.filter((i) => ids.has(i.taskId))) })(),
    submissions: (() => { const ids = new Set(tasks.map((t) => t.id)); return json(submissions.filter((x) => ids.has(x.taskId))) })(),
    attachments: (() => { const ids = new Set(tasks.map((t) => t.id)); return json(attachments.filter((a) => ids.has(a.taskId))) })(),
    templates: json(templates),
    edits: (() => { const ids = new Set(tasks.map((t) => t.id)); return json(edits.filter((e) => ids.has(e.taskId))) })(),
    payments: json(payments),
    packages: json(packages),
    expenses: json(expenses),
    questions: json(questions),
    exams: json(exams),
    attempts: (() => { const ids = new Set(exams.map((e) => e.id)); return json(attempts.filter((x) => ids.has(x.examId))) })(),
    grades: json(grades),
    vocab: json(vocab),
    handouts: json(handouts),
    handoutAssignments: (() => { const sids = new Set(students.map((s) => s.id)); const hids = new Set(handouts.map((h) => h.id)); return json(handoutAssignments.filter((x) => sids.has(x.studentId) && hids.has(x.handoutId))) })(),
    dailyTexts: (() => { const ids = new Set(students.map((s) => s.id)); return json(dailyTexts.filter((x) => ids.has(x.studentId))) })(),
    waitlist: json(waitlist),
    groups: json(groups),
    members: (() => { const gids = new Set(groups.map((g) => g.id)); const sids = new Set(students.map((s) => s.id)); return json(members.filter((x) => gids.has(x.groupId) && sids.has(x.studentId))) })(),
    notes: (() => { const ids = new Set(students.map((s) => s.id)); return json(notes.filter((x) => ids.has(x.studentId))) })(),
    todos: json(todos),
    gconnections: (() => { const ids = new Set(students.map((s) => s.id)); return json(gconnections.filter((x) => ids.has(x.studentId))) })(),
    conversations: json(conversations),
    subHistory: (() => { const tids = new Set(tasks.map((t) => t.id)); return json(subHistory.filter((x) => tids.has(x.taskId))) })(),
    aiJobs: json(aiJobs),
    tickets: (() => { const ids = new Set(students.map((s) => s.id)); return json(tickets.filter((x) => !x.studentId || ids.has(x.studentId))) })(),
    teachers: json(teachers),
    sfeedbacks: (() => { const ids = new Set(sessions.map((s) => s.id)); return json(sfeedbacks.filter((x) => ids.has(x.sessionId))) })(),
    resources: json(resources),
    scheduled: json(scheduled),
    chatMsgs: (() => {
      const sids = new Set(students.map((x) => x.id))
      // دور ۳۶ — BigInt (tgMsgId*) در JSON.stringify می‌شکند؛ به رشته تبدیل
      // می‌شود و سمت گیرنده با BigInt(String(...)) برمی‌گردد.
      const fix = (x: (typeof chatMsgs)[number]) => ({
        ...x,
        tgMsgIdTeacher: x.tgMsgIdTeacher != null ? String(x.tgMsgIdTeacher) : null,
        tgMsgIdStudent: x.tgMsgIdStudent != null ? String(x.tgMsgIdStudent) : null,
        // دور ۳۷ — srcMsgId هم BigInt است
        srcMsgId: x.srcMsgId != null ? String(x.srcMsgId) : null,
      })
      return json((chatMsgs ?? []).filter((x) => sids.has(x.studentId)).map(fix))
    })(),
    // دور ۴۰ — نظرسنجی‌ها با دفاعِ والد: نظرسنجیِ بی‌شاگردِ درتساوی هرگز
    // فرستاده نمی‌شود (همان الگوی dailyTexts/notes)
    surveys: (() => {
      const ids = new Set(students.map((s) => s.id))
      return json(surveys.filter((x) => ids.has(x.studentId)))
    })(),
    // دور ۳ — حذف‌های واقعی همراه payload می‌روند تا نمونهٔ مقابل هم حذف کند
    tombs: await (await import('./tombstones')).tombSet().then((s) => [...s].map((k) => {
      const [table, refId] = k.split(':')
      return { table, refId }
    })),
    settings: settingsRows.map((r) => ({ key: r.key, value: r.value })),
  }
}

// ————————— اعمال اسنپ‌شات (upsert — هیچ‌چیز حذف نمی‌شود) —————————

export interface SyncApplyStats { [table: string]: number }

/** دور ۲۳ (P1-8): رکوردی که اعمال نشد — دیگر در ACK موفق گم نمی‌شود */
export interface SyncFailure { table: string; id: string; error: string }

/**
 * دور ۳ — LWW (آخرین‌نوشته برنده): ردیفی که نسخهٔ محلی‌اش تازه‌تر است با
 * اسنپ‌شات کهنهٔ نمونهٔ مقابل بازنویسی نمی‌شود.
 *
 * باگ حلقهٔ بازخورد: Main↔Cloud هر دو كل DB را برای هم می‌فرستند؛ اگر نمونهٔ
 * مقابل اسنپ‌شاتش را چند ثانیه قبل ساخته باشد و در میانهٔ راه سمتِ ما ردیفی
 * تازه نوشته شده باشد، ingest قبلاً نسخهٔ کهنه را روی نسخهٔ تازه می‌کوفت —
 * «تحویل شاگرد ثبت شد و یک لحظه بعد غیب شد» (بازتولیدشده در دور ۳).
 *
 * دور ۶ — شکستن تساوی مُهرِ زمان (convergence):
 * دور ۵ مُهرِ مساوی را رد می‌کرد تا echo نسخهٔ کهنه را بازنویسی نکند؛ اما این
 * یعنی دو نوشتنِ هم‌زمان (هم‌میلی‌ثانیه) روی یک ردیف در دو نمونه هرگز همگرا
 * نمی‌شود — هر طرف نسخهٔ خودش را نگه می‌دارد و برای ابد دو دادهٔ متفاوت
 * می‌ماند. حالا تساوی با «مهرِ محتوایی» (sha1 ردیفِ استانداردشده) شکسته
 * می‌شود: محتوای یکسان → رد (echo بی‌ضرر)؛ محتوای متفاوت → ردیفی که مهرش
 * بزرگ‌تر است برنده می‌شود — «بزرگ‌تر بودن» تابع خودِ دو نسخه است نه اینکه
 * کدام سمت در حال محاسبه است، پس هر دو نمونه همان برنده را انتخاب می‌کنند
 * و ردیف همگرا می‌شود (مستقل از ترتیب رسیدن پیام‌ها).
 */
/** دور ۳۴ (مرحلهٔ ۳۰) — صادر شد تا تست واحد مستقیم روی LWW بنشیند */
export async function lwwFilter(
  rows: Record<string, unknown>[] | undefined,
  local: { id: string; updatedAt: Date }[],
  opts?: {
    /** خواندنِ ردیف‌های محلیِ کامل — فقط برای شناسه‌های درتساوی (مسیر کم‌تردد) */
    fetchTied?: (ids: string[]) => Promise<Record<string, unknown>[]>
    /** نام جدول برای لگ */
    table?: string
    /** دور ۶ — جبران کجی ساعت همتا (مثبت = ساعت همتا جلوتر؛ از مُهر ورودی کم می‌شود) */
    offsetMs?: number
  }
): Promise<{ keep: Record<string, unknown>[]; stale: Record<string, unknown>[] }> {
  const all = Array.isArray(rows) ? rows : []
  const off = opts?.offsetMs ?? 0
  const lm = new Map(local.map((r) => [r.id, r.updatedAt.getTime()]))
  const keep: Record<string, unknown>[] = []
  const stale: Record<string, unknown>[] = []
  // پاس ۱: دسته‌بندی؛ تساوی‌ها برای پاس ۲ نگه داشته می‌شوند
  const tied: { r: Record<string, unknown>; loc: number }[] = []
  for (const r of all) {
    const loc = lm.get(String(r?.id ?? ''))
    if (loc == null) { keep.push(r); continue } // ردیف جدید — قبول
    const inc = toDate(r.updatedAt)
    if (inc == null) { stale.push(r); continue } // بدون مُهر — محلی برنده
    const eff = inc.getTime() - off
    if (eff > loc) keep.push(r)
    else if (eff === loc) tied.push({ r, loc })
    else stale.push(r)
  }
  // پاس ۲: تساویِ مُهر → مقایسهٔ محتوا (فقط همین چند ردیف خوانده می‌شوند)
  if (tied.length > 0 && opts?.fetchTied) {
    const tiedIds = [...new Set(tied.map((t) => String(t.r?.id ?? '')).filter(Boolean))]
    const fetchedRows = await opts.fetchTied(tiedIds)
    const localRows = new Map(fetchedRows.map((row) => [String(row.id), row]))
    for (const { r } of tied) {
      const locRow = localRows.get(String(r?.id ?? ''))
      if (!locRow) { keep.push(r); continue } // هم‌زمان حذف شده — ردیف فرستنده برنده (مگر سنگ‌مزار بگیردش)
      const hIn = rowHash(r)
      const hLoc = rowHash(locRow)
      if (hIn === hLoc) { stale.push(r); continue } // echo با محتوای یکسان — بازنویسی بی‌فایده
      if (hIn > hLoc) keep.push(r) // برندهٔ قطعی و یکسان در هر دو نمونه
      else stale.push(r)
    }
  } else if (tied.length > 0) {
    // بدون خوانندهٔ کامل، محلی برنده (رفتار دور ۵ — پیش‌فرض امن)
    for (const { r } of tied) stale.push(r)
  }
  return { keep, stale }
}

/** دور ۶ — مهرِ محتوایی ردیف: JSON استانداردشده (تاریخ→ISO) + sha1 */
function rowHash(row: Record<string, unknown>): string {
  try {
    const canon = JSON.stringify(row, (_k, v) => (v instanceof Date ? v.toISOString() : v)) ?? ''
    return createHash('sha1').update(canon).digest('hex')
  } catch {
    return '' // ردیفِ ناشمارش‌پذیر همیشه می‌بازد
  }
}

/** نقشهٔ updatedAt محلی برای یک جدول — خواندن سبک (id + updatedAt) */
async function lwwMap<T extends { id: string; updatedAt: Date }>(fn: () => Promise<T[]>): Promise<T[]> {
  try { return await fn() } catch { return [] }
}

/** مرحلهٔ ۱۷ ممیزی — فیلتر «فقط-جدید» برای جدول‌های append-only (تاریخچهٔ
 * تحویل/کارهای AI): echoِ ردیفِ موجود نه بنویسد و نه در آمار apply بیاید —
 * با LWW فرق دارد: اینها مُهر ویرایش ندارند، فقط رکورد تازه قبول است. */
async function onlyNew(rows: Record<string, unknown>[] | undefined, fetchIds: (ids: string[]) => Promise<{ id: string }[]>): Promise<Record<string, unknown>[]> {
  const arr = Array.isArray(rows) ? rows : []
  if (arr.length === 0) return []
  const ids = [...new Set(arr.map((r) => String(r?.id ?? '')).filter(Boolean))]
  if (ids.length === 0) return []
  let have: Set<string>
  try {
    have = new Set((await fetchIds(ids)).map((x) => x.id))
  } catch { have = new Set() }
  return arr.filter((r) => !have.has(String(r?.id ?? '')))
}

export async function applySyncPayload(p: SyncPayload, opts?: { peerOffsetMs?: number }): Promise<{ stats: SyncApplyStats; failures: SyncFailure[] }> {
  const st: SyncApplyStats = {}
  const failures: SyncFailure[] = []
  const up = <T,>(n: string, fn: (x: T) => Promise<unknown>, rows: T[] | undefined) => {
    if (!Array.isArray(rows)) return Promise.resolve()
    st[n] = 0
    return (async () => {
      for (const r of rows) {
        try {
          await fn(r)
          st[n]++
        } catch (e) {
          // دور ۲۳ (P1-8): رکورد رد شده دیگر بی‌صدا نیست — در پاسخ،ACK و syncLastError می‌آید
          if (failures.length < 50) {
            failures.push({
              table: n,
              id: String((r as { id?: unknown })?.id ?? ''),
              error: (e as { code?: string })?.code ?? String(e instanceof Error ? e.message : e).slice(0, 80),
            })
          }
        }
      }
    })()
  }

  // دور ۳ — همهٔ نقشه‌های updatedAt محلی یک‌بار (موازی) خوانده می‌شوند تا هر
  // ردیفِ کهنه قبل از upsert رد شود؛ نه بعد از نوشتنِ از دست رفته.
  const [
    luStudentsRaw, luSessions, luTasks, luItems, luSubs, luPayments, luPackages, luExpenses,
    luQuestions, luExams, luAttempts, luGrades, luVocab, luHandouts, luHandAsg, luDaily,
    luWaitlist, luTodos, luSfeedbacks, luResources, luScheduled, luTeachers, luChatMsgs,
    luGroups, luMembers, luNotes, luAtts, luTemplates, luEdits, luConvs, luGconn, luTickets,
    luSurveys,
  ] = await Promise.all([
    lwwMap(() => db.student.findMany({ select: { id: true, updatedAt: true, telegramChatId: true, parentChatId: true } })),
    lwwMap(() => db.session.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.task.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.taskItem.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.submission.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.payment.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.package.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.expense.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.question.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.exam.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.examAttempt.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.gradeEntry.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.vocabCard.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.handout.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.handoutAssignment.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.dailyText.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.waitlistEntry.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.teacherTodo.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.sessionFeedback.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.resource.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.scheduledMessage.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.teacher.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.chatMessage.findMany({ select: { id: true, updatedAt: true } })),
    // مرحلهٔ ۱۷ ممیزی — هشت جدولی که fw([]) می‌رفتند (بدون نقشهٔ محلی →
    // هر push همه را نگه می‌داشت؛ ویرایش بین دو نمونه همگرا نمی‌شد و
    // refresh_token گوگل می‌توانست به عقب برگردد) + tickets با ستونِ موجود
    lwwMap(() => db.studentGroup.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.groupMember.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.studentNote.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.taskAttachment.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.taskTemplate.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.taskEdit.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.aIConversation.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.googleConnection.findMany({ select: { id: true, updatedAt: true } })),
    lwwMap(() => db.ticket.findMany({ select: { id: true, updatedAt: true } })),
    // دور ۴۰ — نظرسنجی‌ها: نقشهٔ محلی LWW (بدون آن هر push همه را نگه می‌داشت
    // — همان حفرهٔ هشت‌جدولی مرحلهٔ ۱۷)
    lwwMap(() => db.courseSurvey.findMany({ select: { id: true, updatedAt: true } })),
  ])

  // دور ۶ — خوانندهٔ ردیف کامل هر جدول برای شکستن تساوی مُهر با محتوا.
  // فقط ردیف‌های درتساوی خوانده می‌شوند (مسیر کم‌تردد) — نقشهٔ سبک بالا دست‌نخورده می‌ماند.
  const FULL_ROW: Record<string, (ids: string[]) => Promise<Record<string, unknown>[]>> = {
    students: (ids) => db.student.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    sessions: (ids) => db.session.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    tasks: (ids) => db.task.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    items: (ids) => db.taskItem.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    submissions: (ids) => db.submission.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    payments: (ids) => db.payment.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    packages: (ids) => db.package.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    expenses: (ids) => db.expense.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    questions: (ids) => db.question.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    exams: (ids) => db.exam.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    attempts: (ids) => db.examAttempt.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    grades: (ids) => db.gradeEntry.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    vocab: (ids) => db.vocabCard.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    handouts: (ids) => db.handout.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    handoutAssignments: (ids) => db.handoutAssignment.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    dailyTexts: (ids) => db.dailyText.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    waitlist: (ids) => db.waitlistEntry.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    todos: (ids) => db.teacherTodo.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    sfeedbacks: (ids) => db.sessionFeedback.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    resources: (ids) => db.resource.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    scheduled: (ids) => db.scheduledMessage.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    // دور ۳۵ — گفتگوی استاد↔شاگرد در مسیر LWW
    chatMsgs: (ids) => db.chatMessage.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    // مرحلهٔ ۱۷ ممیزی — جدول‌های تازه در مسیر LWW
    groups: (ids) => db.studentGroup.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    members: (ids) => db.groupMember.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    notes: (ids) => db.studentNote.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    attachments: (ids) => db.taskAttachment.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    templates: (ids) => db.taskTemplate.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    edits: (ids) => db.taskEdit.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    conversations: (ids) => db.aIConversation.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    gconnections: (ids) => db.googleConnection.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    tickets: (ids) => db.ticket.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
    // دور ۴۰ — خوانندهٔ ردیف کامل نظرسنجی برای شکستن تساوی مُهر
    surveys: (ids) => db.courseSurvey.findMany({ where: { id: { in: ids } } }) as unknown as Promise<Record<string, unknown>[]>,
  }
  // دور ۶ — جبران کجی ساعت همتا: فقط اختلاف‌های معنادار (>۱ ثانیه) اعمال می‌شوند.
  // پیش‌فرض از اندازه‌گیریِ بیکن (مُهرِ HTTP Date) می‌آید؛ تست می‌تواند صریح بدهد.
  const rawOff = opts?.peerOffsetMs ?? peerOffsetMs ?? 0
  const offsetMs = Math.abs(rawOff) > 1_000 ? rawOff : 0

  const fw = async (rows: Record<string, unknown>[] | undefined, local: { id: string; updatedAt: Date }[], table: string) =>
    (await lwwFilter(rows, local, { fetchTied: FULL_ROW[table], table, offsetMs }))
      .keep.filter((r) => !tombs.has(`${table}:${String(r?.id ?? '')}`))

  // ——— دور ۳ — سنگ‌مزارها: ———
  // ۱) سنگ‌مزارهای payload ثبت می‌شوند (حذف در نمونهٔ فرستنده رخ داده)
  // ۲) رکوردهای محلیِ سنگ‌مزارشده در payload ورودی حذف می‌شوند (حذف می‌پیچد)
  // ۳) ردیف‌های payload که محلی tombstone دارند رد می‌شوند (echo دیگراحیا نمی‌کند)
  const { tombSet } = await import('./tombstones')
  const tombs = await tombSet()
  const inTombs = Array.isArray(p.tombs) ? p.tombs : []
  const byTableDel = new Map<string, string[]>()
  for (const t of inTombs) {
    if (!t?.table || !t?.refId) continue
    const tombKey = `${t.table}:${t.refId}`
    // مرحلهٔ ۱۸ ممیزی — فقط tombهای جدید: همتا هر بار کل مجموعهٔ tombهایش را
    // می‌فرستد؛ ثبتِ تکراریِ شناخته‌شده N upsert بیهوده در هر پوش می‌زد
    // (و حذفِ دوبارهٔ شناخته‌شده هم idempotent ولی بی‌فایده است)
    if (tombs.has(tombKey)) continue
    try {
      await db.syncTomb.upsert({
        where: { table_refId: { table: t.table, refId: t.refId } },
        update: { deletedAt: toDate(t.deletedAt) ?? new Date() },
        create: { table: t.table, refId: t.refId, deletedAt: toDate(t.deletedAt) ?? new Date() },
      })
    } catch { /* سندباکس قدیمی */ }
    tombs.add(tombKey)
    const arr = byTableDel.get(t.table) || []
    arr.push(t.refId)
    byTableDel.set(t.table, arr)
  }
  if (byTableDel.size > 0) {
    // حذفِ هم‌تراز با فرستنده — مدل هر جدول را می‌دانیم
    const delMap: Record<string, (ids: string[]) => Promise<unknown>> = {
      students: (ids) => db.student.deleteMany({ where: { id: { in: ids } } }),
      tasks: (ids) => db.task.deleteMany({ where: { id: { in: ids } } }),
      items: (ids) => db.taskItem.deleteMany({ where: { id: { in: ids } } }),
      submissions: (ids) => db.submission.deleteMany({ where: { id: { in: ids } } }),
      sessions: (ids) => db.session.deleteMany({ where: { id: { in: ids } } }),
      payments: (ids) => db.payment.deleteMany({ where: { id: { in: ids } } }),
      packages: (ids) => db.package.deleteMany({ where: { id: { in: ids } } }),
      expenses: (ids) => db.expense.deleteMany({ where: { id: { in: ids } } }),
      questions: (ids) => db.question.deleteMany({ where: { id: { in: ids } } }),
      exams: (ids) => db.exam.deleteMany({ where: { id: { in: ids } } }),
      attempts: (ids) => db.examAttempt.deleteMany({ where: { id: { in: ids } } }),
      grades: (ids) => db.gradeEntry.deleteMany({ where: { id: { in: ids } } }),
      vocab: (ids) => db.vocabCard.deleteMany({ where: { id: { in: ids } } }),
      handouts: (ids) => db.handout.deleteMany({ where: { id: { in: ids } } }),
      handoutAssignments: (ids) => db.handoutAssignment.deleteMany({ where: { id: { in: ids } } }),
      dailyTexts: (ids) => db.dailyText.deleteMany({ where: { id: { in: ids } } }),
      waitlist: (ids) => db.waitlistEntry.deleteMany({ where: { id: { in: ids } } }),
      todos: (ids) => db.teacherTodo.deleteMany({ where: { id: { in: ids } } }),
      sfeedbacks: (ids) => db.sessionFeedback.deleteMany({ where: { id: { in: ids } } }),
      resources: (ids) => db.resource.deleteMany({ where: { id: { in: ids } } }),
      scheduled: (ids) => db.scheduledMessage.deleteMany({ where: { id: { in: ids } } }),
      chatMsgs: (ids) => db.chatMessage.deleteMany({ where: { id: { in: ids } } }),
      // دور ۲۰ — استادها هم حذفِ سنگ‌مزاری می‌خوردند (قبلاً نه LWW داشتند نه delMap):
      // echoهای استاد-تستیِ سوئیت‌ها برای همیشه برمی‌گشتند و بازگردانیِ رمزِ حسابِ واقعی
      // را می‌توانست بی‌صدا برگرداند
      teachers: (ids) => db.teacher.deleteMany({ where: { id: { in: ids } } }),
      // دور ۱۲ — قالب‌ها sync می‌شدند ولی حذفشان نمی‌پیچید (delMap نبود):
      // قالبِ حذف‌شده روی همتا برای همیشه می‌ماند و با echo برمی‌گشت
      templates: (ids) => db.taskTemplate.deleteMany({ where: { id: { in: ids } } }),
      // آپدیت بزرگ — هفت جدولی که سنگ‌مزار می‌گرفتند ولی delMap نداشتند:
      // حذفِ آنها روی همتا هرگز اجرا نمی‌شد → واگراییِ همیشگی دو نمونه
      edits: (ids) => db.taskEdit.deleteMany({ where: { id: { in: ids } } }),
      attachments: (ids) => db.taskAttachment.deleteMany({ where: { id: { in: ids } } }),
      gconnections: (ids) => db.googleConnection.deleteMany({ where: { id: { in: ids } } }),
      notes: (ids) => db.studentNote.deleteMany({ where: { id: { in: ids } } }),
      members: (ids) => db.groupMember.deleteMany({ where: { id: { in: ids } } }),
      groups: (ids) => db.studentGroup.deleteMany({ where: { id: { in: ids } } }),
      conversations: (ids) => db.aIConversation.deleteMany({ where: { id: { in: ids } } }),
      subHistory: (ids) => db.submissionHistory.deleteMany({ where: { id: { in: ids } } }),
      // دور ۴۰ — حذفِ نظرسنجی بین دو نمونه هم می‌پیچد (قبل از students تا FK نگیرد)
      surveys: (ids) => db.courseSurvey.deleteMany({ where: { id: { in: ids } } }),
    }
    // دور ۱۲ — ترتیب حذف فرزند-اول/پدر-آخر: سنگ‌مزارها به ترتیب درجِ فرستنده
    // می‌آیند (entombStudentCascade اول پدر را می‌نویسد) — با FK فعال (دور ۱۱)
    // حذفِ پدرِ بی‌فرزند-حذف‌شده بی‌صدا می‌شکست و ردیف پدر روی همتا یتیم می‌ماند.
    const DEL_ORDER: Record<string, number> = {
      items: 0, submissions: 1, payments: 2, packages: 3, grades: 4, vocab: 5,
      scheduled: 6, dailyTexts: 7, handoutAssignments: 8, sfeedbacks: 9, attempts: 10,
      questions: 11, exams: 12, expenses: 13, todos: 14, waitlist: 15, resources: 16,
      handouts: 17, edits: 18, attachments: 19, gconnections: 20, members: 21, templates: 22,
      teachers: 23, notes: 24, groups: 25, conversations: 26, tickets: 27,
      subHistory: 28, aiJobs: 29, chatMsgs: 5.5,
      // دور ۴۰ — نظرسنجی‌ها فرزندِ Student؛ قبل از پدر حذف شوند
      surveys: 27.5,
      tasks: 30, sessions: 31, students: 40,
    }
    const ordered = [...byTableDel.entries()].sort(
      (a, b) => (DEL_ORDER[a[0]] ?? 25) - (DEL_ORDER[b[0]] ?? 25)
    )
    for (const [table, ids] of ordered) {
      const fn = delMap[table]
      if (fn) await fn(ids).catch((e) => {
        // دور ۲۳ (P1-8): حذفِ سنگ‌مزاریِ ناکام دیگر در نتیجهٔ موفق گم نمی‌شود
        if (failures.length < 50) {
          failures.push({
            table,
            id: ids.slice(0, 3).join(','),
            error: String(e instanceof Error ? e.message : e).slice(0, 80),
          })
        }
        console.warn(`[sync] حذف سنگ‌مزاری ${table} ناکام:`, e instanceof Error ? e.message : e)
      })
    }
  } // پایان if byTableDel

  // ——— دور ۴ — گارد عمومی ارجاع (FK) ———
  // فرزندی که پدرش نه در payload است، نه در DB، یا پدرش سنگ‌مزار شده
  // (حذف لوکال — cascade از قبل رفته) بی‌صدا رد می‌شود. قبلاً فقط
  // items/payments/packages گارد داشتند؛ edits بی‌والدِ نمونهٔ ابر در هر
  // پوش ۷۶ prisma:error می‌ریخت.
  const fkFilter = async (
    rows: Record<string, unknown>[] | undefined,
    fk: string,
    opts: { payload?: Record<string, unknown>[]; db: (ids: string[]) => Promise<{ id: string }[]>; tomb: string }
  ): Promise<Record<string, unknown>[]> => {
    if (!Array.isArray(rows)) return []
    const valid = new Set<string>((opts.payload ?? []).map((r) => String(r?.id ?? '')).filter(Boolean))
    const cands = [...new Set(rows.map((r) => String(r?.[fk] ?? '')).filter((x) => x && !valid.has(x)))]
    if (cands.length > 0) {
      try { for (const r of await opts.db(cands)) valid.add(r.id) } catch { /* جدول در این نسخه نیست */ }
    }
    for (const id of valid) if (tombs.has(`${opts.tomb}:${id}`)) valid.delete(id)
    return rows.filter((r) => valid.has(String(r?.[fk] ?? '')))
  }
  const fkStudent = (rows: Record<string, unknown>[] | undefined) => fkFilter(rows, 'studentId', {
    payload: p.students as Record<string, unknown>[], db: (ids) => db.student.findMany({ where: { id: { in: ids } }, select: { id: true } }), tomb: 'students',
  })
  // دور ۲۰ — نسخهٔ نال‌پذیر برای جدول‌هایی که studentId اختیاری دارند (پیامِ همگانی):
  // ردیفِ بی‌شاگرد اصلاً FK ندارد و همان‌طور اعمال می‌شود؛ ردیفِ با شاگرد مثل قبل والدِ معتبر می‌خواهد.
  const fkStudentOpt = async (rows: Record<string, unknown>[] | undefined): Promise<Record<string, unknown>[]> => {
    if (!Array.isArray(rows)) return []
    const withId = rows.filter((r) => String(r?.studentId ?? '') !== '')
    const noId = rows.filter((r) => String(r?.studentId ?? '') === '')
    return [...(await fkStudent(withId)), ...noId]
  }
  const fkTask = (rows: Record<string, unknown>[] | undefined) => fkFilter(rows, 'taskId', {
    payload: p.tasks as Record<string, unknown>[], db: (ids) => db.task.findMany({ where: { id: { in: ids } }, select: { id: true } }), tomb: 'tasks',
  })

  // شاگرد: LWW + استثنای اتصال — ردیفِ کهنه‌ای که «اتصالِ تلگرام جدید» می‌آورد
  // (شاگرد روی ابر /start زده) فقط فیلدهای اتصال را ادغام می‌کند نه کل ردیف را.
  const { keep: fwStudents, stale: staleStudents } = await lwwFilter(p.students as Record<string, unknown>[], luStudentsRaw, {
    fetchTied: FULL_ROW.students, table: 'students', offsetMs,
  })
  const fwStudentsLive = fwStudents.filter((r) => !tombs.has(`students:${String(r?.id ?? '')}`))
  for (const s of staleStudents) {
    const id = String(s?.id ?? '')
    const loc = luStudentsRaw.find((r) => r.id === id)
    if (!loc) continue
    const tg = S(s.telegramChatId)
    const pc = S(s.parentChatId)
    if ((tg && !loc.telegramChatId) || (pc && !loc.parentChatId)) {
      await db.student.update({
        where: { id },
        data: {
          ...(tg && !loc.telegramChatId ? { telegramChatId: tg } : {}),
          ...(pc && !loc.parentChatId ? { parentChatId: pc } : {}),
        },
      }).catch(() => {})
      st.linkMerge = (st.linkMerge || 0) + 1
    }
  }

  // ردیف کامل (نسخهٔ ۱۵): همان دادهٔ create در update هم می‌رود — هیچ ستونی
  // هنگام ویرایش نمی‌افتد (حتی null شدنِ فیلدهای نمونهٔ مقابل)
  // مرحلهٔ ۷ ممیزی — ۱۸ ستونِ جاافتادهٔ Student اضافه شد: قبلاً هیچ‌کدام بین دو
  // نمونه منتقل نمی‌شدند؛ badges/photoPath در fingerprint (s4) بودند ولی در
  // payload اعمال نمی‌شدند → دو نمونه برای همیشه واگرا و fingerprint صفر نمی‌شد؛
  // نرخ ساعتی/تخفیف/شروع صورت‌حساب در ابر غلط می‌ماند؛ هدف/منابع/سبک یادگیری/
  // نشان‌ها/سکوت/پوشهٔ درایو/معرف همگی گم می‌شدند. payload از قبل ردیفِ کامل
  // (db.student.findMany) می‌فرستد — فقط مسیرِ apply کم می‌گذاشت.
  await up('students', (s: Record<string, unknown>) => {
    const data = {
      name: T(s.name, 200) ?? '', email: T(s.email, 200), level: T(s.level, 100), notes: T(s.notes, 1000),
      token: String(s.token), parentToken: S(s.parentToken), telegramChatId: S(s.telegramChatId),
      parentChatId: S(s.parentChatId), status: S(s.status) ?? 'active', parentEmail: S(s.parentEmail),
      archived: Boolean(s.archived), permissions: S(s.permissions), familyKey: S(s.familyKey),
      teacherId: S(s.teacherId), xp: N(s.xp) ?? 0, birthday: S(s.birthday),
      // ——— مرحلهٔ ۷: ستون‌های پروفایل، مالی، گیمیفیکیشن و AI ———
      birthYear: N(s.birthYear), goal: S(s.goal), materials: S(s.materials),
      monthlyGoalMinutes: N(s.monthlyGoalMinutes), recordPracticeMin: N(s.recordPracticeMin) ?? 0,
      badges: S(s.badges), photoPath: S(s.photoPath), driveFolderId: S(s.driveFolderId),
      silencioUntil: toDate(s.silencioUntil),
      hourlyRate: N(s.hourlyRate), discountPercent: N(s.discountPercent),
      billingStart: toDate(s.billingStart), debtRemindedAt: toDate(s.debtRemindedAt),
      tags: T(s.tags, 1000), learningStyle: T(s.learningStyle, 100), analysis: T(s.analysis, 8000),
      aiMode: Boolean(s.aiMode), referredBy: S(s.referredBy),
      createdAt: toDate(s.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(s.updatedAt) ?? new Date()
    return db.student.upsert({ where: { id: String(s.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(s.id), ...data, updatedAt: uAt } })
  }, fwStudentsLive)

  await up('sessions', (x: Record<string, unknown>) => {
    const date = toDate(x.date)
    if (!x.id || !x.studentId || !date) return Promise.resolve()
    // ردیف کامل (نسخهٔ ۱۵): لغو/جبرانی/ویرایش موضوع/تایید شاگرد — همهٔ ستون‌ها
    // مرحلهٔ ۸ ممیزی — حضور و غیاب (attendance/lateMin/attendanceNote)، استاد جایگزین
    // و جلسهٔ جبرانیِ مرجع (makeupForId) اضافه شد — قبلاً غیبتِ ثبت‌شده در یک نمونه
    // هیچ‌وقت به نمونهٔ دیگر نمی‌رسید (و در fingerprint هم نبود → واگرایی نامرئی).
    const data = {
      studentId: String(x.studentId), date,
      durationMin: Number(x.durationMin) || 0, topics: T(x.topics, 1000) ?? '',
      notes: S(x.notes), status: S(x.status) ?? 'held', billable: Boolean(x.billable),
      groupId: S(x.groupId), createdAt: toDate(x.createdAt) ?? new Date(),
      remindedAt: toDate(x.remindedAt),
      attendance: S(x.attendance), lateMin: N(x.lateMin),
      attendanceNote: S(x.attendanceNote), substituteName: S(x.substituteName),
      makeupForId: S(x.makeupForId),
      confirmStatus: S(x.confirmStatus), confirmSentAt: toDate(x.confirmSentAt),
      confirmMsgId: x.confirmMsgId == null ? null : Number(x.confirmMsgId),
      confirmAnswerAt: toDate(x.confirmAnswerAt), confirmNote: S(x.confirmNote),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.session.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudent(p.sessions as Record<string, unknown>[]), luSessions, 'sessions'))

  await up('tasks', (t: Record<string, unknown>) => {
    // ردیف کامل (نسخهٔ ۱۵): وضعیت، مهلت، تایمر، تعویق و همهٔ ستون‌ها
    const data = {
      studentId: String(t.studentId), title: String(t.title),
      dueDate: toDate(t.dueDate), status: String(t.status ?? 'pending'),
      sentAt: toDate(t.sentAt), sentVia: S(t.sentVia),
      recurring: Boolean(t.recurring), recurringWeekday: N(t.recurringWeekday),
      recurringDueDays: N(t.recurringDueDays), parentTaskId: S(t.parentTaskId),
      dependsOnTaskId: S(t.dependsOnTaskId), pairId: S(t.pairId),
      remindedAt: toDate(t.remindedAt), reminderCount: Math.max(0, N(t.reminderCount) ?? 0),
      parentAlertedAt: toDate(t.parentAlertedAt),
      tgSentAt: toDate(t.tgSentAt), timeSpentMin: N(t.timeSpentMin),
      timeReportedAt: toDate(t.timeReportedAt), timeAskedAt: toDate(t.timeAskedAt),
      timerStartedAt: toDate(t.timerStartedAt),
      extReqAt: toDate(t.extReqAt), extReqDays: N(t.extReqDays), extReqNote: S(t.extReqNote),
      extStatus: S(t.extStatus),
      createdAt: toDate(t.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(t.updatedAt) ?? new Date()
    return db.task.upsert({ where: { id: String(t.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(t.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudent(p.tasks as Record<string, unknown>[]), luTasks, 'tasks'))

  await up('items', (i: Record<string, unknown>) => {
    // ردیف کامل (نسخهٔ ۱۵): untick هم می‌شود (done واقعی، نه فقط true)
    const data = {
      taskId: String(i.taskId), text: String(i.text),
      order: Number(i.order) || 0, done: Boolean(i.done), doneAt: toDate(i.doneAt),
      difficulty: N(i.difficulty), confidence: N(i.confidence),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(i.updatedAt) ?? new Date()
    return db.taskItem.upsert({ where: { id: String(i.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(i.id), ...data, updatedAt: uAt } })
  }, await fw(await fkTask(p.items as Record<string, unknown>[]), luItems, 'items'))

  await up('submissions', (x: Record<string, unknown>) => {
    if (!x.id || !x.taskId) return Promise.resolve()
    // ردیف کامل (نسخهٔ ۱۵): نمره/بازخورد/صوت شاگرد و بازخورد صوتی استاد
    const data = {
      taskId: String(x.taskId), driveLink: T(x.driveLink, 600), note: T(x.note, 2000),
      fileName: T(x.fileName, 300), filePath: T(x.filePath, 300), quality: N(x.quality), feedback: T(x.feedback, 2000),
      audioPath: T(x.audioPath, 300), audioName: T(x.audioName, 300), practiceSeconds: N(x.practiceSeconds),
      feedbackAudioPath: S(x.feedbackAudioPath), feedbackAudioName: S(x.feedbackAudioName),
      studentDriveLink: S(x.studentDriveLink),
      submittedAt: toDate(x.submittedAt) ?? new Date(), checkedAt: toDate(x.checkedAt),
      // مرحلهٔ ۱۷ ممیزی — نوبتِ تحویل مجدد از payload نمی‌افتاد؛ هر echo
      // شمارندهٔ شاگرد را به ۱ برمی‌گرداند و تاریخچهٔ تحویل گم می‌شد
      attemptNo: N(x.attemptNo) ?? 1,
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.submission.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkTask(p.submissions as Record<string, unknown>[]), luSubs, 'submissions'))

  await up('attachments', (a: Record<string, unknown>) => {
    if (!a.id || !a.taskId || !a.filePath) return Promise.resolve()
    // دور ۳۳ (مرحلهٔ ۲۷ ممیزی) — کلید ذخیرهٔ «لوکال» فقط روی نمونهٔ
    // فرستنده معنا دارد؛ روی این نمیشه فایل وجود ندارد و پیوست بعد از
    // سینک شکسته می‌شود. بی‌صدا upsert نکن — در failures گزارش بده تا
    // فرستنده در syncLastError ببیند و فایل را روی درایو بگذارد.
    const key = String(a.filePath)
    if (!key.startsWith('drv-')) {
      if (failures.length < 50) {
        failures.push({
          table: 'attachments',
          id: String(a.id),
          error: `local-file-key:${key.slice(0, 40)} — فایل فقط روی نمونهٔ فرستنده است؛ برای هم‌گرایی روی درایو بارگذاری شود`,
        })
      }
      return Promise.resolve()
    }
    const data = {
      taskId: String(a.taskId), fileName: String(a.fileName ?? ''), filePath: key,
      createdAt: toDate(a.createdAt) ?? new Date(),
    }
    // مرحلهٔ ۱۷ ممیزی — مُهر نویسندهٔ اصلی حفظ می‌شود؛ LWW فعال شد
    const uAt = toDate(a.updatedAt) ?? new Date()
    return db.taskAttachment.upsert({ where: { id: String(a.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(a.id), ...data, updatedAt: uAt } })
  }, await fw(await fkTask(p.attachments as Record<string, unknown>[]), luAtts, 'attachments'))

  await up('templates', (t: Record<string, unknown>) => {
    const data = {
      name: String(t.name), items: typeof t.items === 'string' ? t.items : JSON.stringify(t.items),
      createdAt: toDate(t.createdAt) ?? new Date(),
    }
    // مرحلهٔ ۱۷ ممیزی — مُهر نویسندهٔ اصلی حفظ می‌شود؛ LWW فعال شد
    const uAt = toDate(t.updatedAt) ?? new Date()
    return db.taskTemplate.upsert({ where: { id: String(t.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(t.id), ...data, updatedAt: uAt } })
    // دور ۱۲ — fw جاافتاده بود: قالب بدون فیلتر سنگ‌مزار اعمال می‌شد و
    // هر پوش ابر، قالبِ حذف‌شده را زنده برمی‌گرداند (echo برای templates)
  }, await fw(p.templates as Record<string, unknown>[], luTemplates, 'templates'))

  await up('edits', (e: Record<string, unknown>) => {
    if (!e.id || !e.taskId || !e.summary) return Promise.resolve()
    const data = { taskId: String(e.taskId), summary: String(e.summary), at: toDate(e.at) ?? new Date() }
    // مرحلهٔ ۱۷ ممیزی — مُهر نویسندهٔ اصلی حفظ می‌شود؛ LWW فعال شد
    const uAt = toDate(e.updatedAt) ?? new Date()
    return db.taskEdit.upsert({ where: { id: String(e.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(e.id), ...data, updatedAt: uAt } })
  }, await fw(await fkTask(p.edits as Record<string, unknown>[]), luEdits, 'edits'))

  // دور ۴ — گارد fkStudent جایگزین فیلتر دستیِ دور ۲ شد (items/payments/packages حالا همه از یک مسیر می‌روند)
  await up('payments', (x: Record<string, unknown>) => {
    // ردیف کامل (نسخهٔ ۱۵): تأیید/رد/ویرایش پرداخت
    const data = {
      studentId: String(x.studentId), teacherId: S(x.teacherId),
      // دور ۴۶ — کلمپ همسو با سقف اسکیما: ردیف فاسد/بدون سقفِ peer بدهی را Infinity نمی‌کند
      amount: Math.min(Math.max(Number(x.amount) || 0, 0), 1e12), kind: S(x.kind) ?? 'tuition', method: S(x.method),
      status: S(x.status) ?? 'approved', source: S(x.source) ?? 'panel',
      receiptPath: S(x.receiptPath), note: S(x.note), dueAt: toDate(x.dueAt),
      paidAt: toDate(x.paidAt) ?? null, createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.payment.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudent(p.payments as Record<string, unknown>[]), luPayments, 'payments'))

  await up('packages', (x: Record<string, unknown>) => {
    // ردیف کامل (نسخهٔ ۱۵): مصرف جلسه، انقضا، ویرایش عنوان/یادداشت
    const data = {
      studentId: String(x.studentId), teacherId: S(x.teacherId), title: String(x.title),
      sessionsCount: Number(x.sessionsCount) || 0, price: N(x.price) ?? 0, usedCount: N(x.usedCount) ?? 0,
      usedSessionIds: S(x.usedSessionIds), status: S(x.status) ?? 'active', note: S(x.note),
      purchasedAt: toDate(x.purchasedAt) ?? new Date(), expiresAt: toDate(x.expiresAt),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.package.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudent(p.packages as Record<string, unknown>[]), luPackages, 'packages'))

  await up('expenses', (x: Record<string, unknown>) => {
    const data = {
      teacherId: S(x.teacherId), title: T(x.title, 300) ?? '',
      // دور ۴۶ — کلمپ همسو با سقف اسکیما
      amount: Math.min(Math.max(Number(x.amount) || 0, 0), 1e12),
      category: S(x.category), note: S(x.note), spentAt: toDate(x.spentAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.expense.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(p.expenses as Record<string, unknown>[], luExpenses, 'expenses'))

  await up('questions', (x: Record<string, unknown>) => {
    const data = {
      teacherId: S(x.teacherId), category: S(x.category) ?? 'mixed', level: S(x.level),
      type: S(x.type) ?? 'mc', text: T(x.text, 2000) ?? '', options: T(x.options, 1000), answer: T(x.answer, 1000),
      explanation: S(x.explanation), audioPath: S(x.audioPath), tags: S(x.tags),
      createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.question.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(p.questions as Record<string, unknown>[], luQuestions, 'questions'))

  await up('exams', (x: Record<string, unknown>) => {
    // ردیف کامل (نسخهٔ ۱۵): باز/بسته‌شدن، ویرایش سؤال‌ها/سطح/مدت
    const data = {
      teacherId: S(x.teacherId), studentId: S(x.studentId), groupId: S(x.groupId),
      title: T(x.title, 300) ?? '', kind: S(x.kind) ?? 'quiz', level: S(x.level), status: S(x.status) ?? 'open',
      durationMin: N(x.durationMin), shuffle: Boolean(x.shuffle), showAnswers: Boolean(x.showAnswers),
      questionIds: String(x.questionIds ?? '[]'), levelBands: S(x.levelBands), token: String(x.token),
      createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.exam.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(p.exams as Record<string, unknown>[], luExams, 'exams'))

  await up('attempts', (x: Record<string, unknown>) => {
    if (!x.id || !x.examId) return Promise.resolve()
    const data = {
      examId: String(x.examId), studentId: String(x.studentId), answers: S(x.answers),
      score: N(x.score), autoScore: N(x.autoScore), suggestedLevel: S(x.suggestedLevel), feedback: S(x.feedback),
      startedAt: toDate(x.startedAt) ?? new Date(), finishedAt: toDate(x.finishedAt),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.examAttempt.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkFilter(p.attempts as Record<string, unknown>[], 'examId', {
    payload: p.exams as Record<string, unknown>[], db: (ids) => db.exam.findMany({ where: { id: { in: ids } }, select: { id: true } }), tomb: 'exams',
  }), luAttempts, 'attempts'))

  await up('grades', (x: Record<string, unknown>) => {
    // ردیف کامل (نسخهٔ ۱۵): ویرایش نمره/عنوان/نوع
    const data = {
      studentId: String(x.studentId), title: String(x.title), score: Number(x.score) || 0,
      maxScore: N(x.maxScore) ?? 20, kind: S(x.kind) ?? 'exam', note: S(x.note),
      at: toDate(x.at) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.gradeEntry.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudent(p.grades as Record<string, unknown>[]), luGrades, 'grades'))

  await up('vocab', (x: Record<string, unknown>) => {
    // ردیف کامل (نسخهٔ ۱۵): جعبهٔ لایتنر، واژه، زمان مرور بعدی
    const data = {
      studentId: String(x.studentId), front: String(x.front), back: String(x.back),
      example: S(x.example), box: N(x.box) ?? 0, streak: N(x.streak) ?? 0,
      nextReviewAt: toDate(x.nextReviewAt) ?? new Date(), source: S(x.source) ?? 'manual',
      createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.vocabCard.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudent(p.vocab as Record<string, unknown>[]), luVocab, 'vocab'))

  await up('handouts', (x: Record<string, unknown>) => {
    const data = {
      teacherId: S(x.teacherId), title: T(x.title, 300) ?? '', level: S(x.level),
      tags: T(x.tags, 1000), content: T(x.content, 20000) ?? '', analysis: T(x.analysis, 8000),
      analyzedAt: toDate(x.analyzedAt), createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.handout.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(p.handouts as Record<string, unknown>[], luHandouts, 'handouts'))

  await up('handoutAssignments', (x: Record<string, unknown>) => {
    if (!x.id || !x.studentId || !x.handoutId) return Promise.resolve()
    const data = {
      studentId: String(x.studentId), handoutId: String(x.handoutId), status: S(x.status) ?? 'active',
      source: S(x.source) ?? 'teacher', createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.handoutAssignment.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkFilter(await fkStudent(p.handoutAssignments as Record<string, unknown>[]), 'handoutId', {
    payload: p.handouts as Record<string, unknown>[], db: (ids) => db.handout.findMany({ where: { id: { in: ids } }, select: { id: true } }), tomb: 'handouts',
  }), luHandAsg, 'handoutAssignments'))

  await up('dailyTexts', (x: Record<string, unknown>) => {
    if (!x.id || !x.studentId) return Promise.resolve()
    const data = {
      studentId: String(x.studentId), content: T(x.content, 8000) ?? '',
      source: S(x.source) ?? 'panel', aiFeedback: T(x.aiFeedback, 8000), aiScore: N(x.aiScore),
      status: S(x.status) ?? 'pending', aiTeacherNote: S(x.aiTeacherNote), aiMeta: S(x.aiMeta),
      at: toDate(x.at) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.dailyText.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudent(p.dailyTexts as Record<string, unknown>[]), luDaily, 'dailyTexts'))

  await up('waitlist', (x: Record<string, unknown>) => {
    const data = {
      teacherId: S(x.teacherId), name: T(x.name, 200) ?? '', phone: T(x.phone, 50), level: T(x.level, 100),
      source: S(x.source) ?? 'manual', status: S(x.status) ?? 'waitlist',
      trialAt: toDate(x.trialAt), note: S(x.note), createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.waitlistEntry.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(p.waitlist as Record<string, unknown>[], luWaitlist, 'waitlist'))

  await up('groups', (x: Record<string, unknown>) => {
    const data = {
      teacherId: S(x.teacherId), name: String(x.name), level: S(x.level),
      capacity: N(x.capacity) ?? 6, note: S(x.note), createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // مرحلهٔ ۱۷ ممیزی — مُهر نویسندهٔ اصلی حفظ می‌شود؛ LWW فعال شد
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.studentGroup.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(p.groups as Record<string, unknown>[], luGroups, 'groups'))

  await up('members', (x: Record<string, unknown>) => {
    if (!x.id || !x.groupId || !x.studentId) return Promise.resolve()
    const data = { groupId: String(x.groupId), studentId: String(x.studentId), createdAt: toDate(x.createdAt) ?? new Date() }
    // مرحلهٔ ۱۷ ممیزی — مُهر نویسندهٔ اصلی حفظ می‌شود؛ LWW فعال شد
    const uAt = toDate(x.updatedAt) ?? new Date()
    // مرحلهٔ ۱۶ ممیزی — @@unique([groupId, studentId]) نشسته: merge ابری که
    // عضوِ تکراری با id متفاوت می‌فرست P2002 می‌گیرد — رکورد echo-safe نچسبد، صف ادامه یابد
    return db.groupMember.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
      .catch((e: unknown) => { if ((e as { code?: string })?.code !== 'P2002') throw e })
  }, await fw(await fkFilter(await fkStudent(p.members as Record<string, unknown>[]), 'groupId', {
    payload: p.groups as Record<string, unknown>[], db: (ids) => db.studentGroup.findMany({ where: { id: { in: ids } }, select: { id: true } }), tomb: 'groups',
  }), luMembers, 'members'))

  await up('notes', (x: Record<string, unknown>) => {
    if (!x.id || !x.studentId) return Promise.resolve()
    const data = { studentId: String(x.studentId), text: String(x.text), createdAt: toDate(x.createdAt) ?? new Date() }
    // مرحلهٔ ۱۷ ممیزی — مُهر نویسندهٔ اصلی حفظ می‌شود؛ LWW فعال شد
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.studentNote.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudent(p.notes as Record<string, unknown>[]), luNotes, 'notes'))

  await up('todos', (x: Record<string, unknown>) => {
    // ردیف کامل (نسخهٔ ۱۵): انجام‌شدن (true و false)، ویرایش عنوان/سررسید
    const data = {
      teacherId: S(x.teacherId), title: T(x.title, 300) ?? '', done: Boolean(x.done),
      kind: S(x.kind) ?? 'todo', dueAt: toDate(x.dueAt), sessionId: S(x.sessionId),
      studentId: S(x.studentId), note: S(x.note), createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.teacherTodo.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(p.todos as Record<string, unknown>[], luTodos, 'todos'))

  // ——— اتصال‌های گوگل درایوِ شخصی شاگردها (نسخهٔ ۱۵) — اتصال‌ها بین دو نمونه سینک می‌شوند
  // تا رباتِ نمونهٔ اصلی بتواند تحویل‌ها را در درایو شاگرد آپلود کند ———
  await up('gconnections', (x: Record<string, unknown>) => {
    if (!x.id || !x.studentId) return Promise.resolve()
    const data = {
      studentId: String(x.studentId), googleEmail: String(x.googleEmail || ''),
      refreshToken: String(x.refreshToken || ''), rootFolderId: S(x.rootFolderId),
      sharedWithTeacher: Boolean(x.sharedWithTeacher), status: String(x.status || 'active'),
      lastError: S(x.lastError), filesCount: N(x.filesCount) ?? 0,
      connectedAt: toDate(x.connectedAt) ?? new Date(),
    }
    // مرحلهٔ ۱۷ ممیزی — refresh_token هرگز به عقب برنگردد: مُهر نویسندهٔ
    // اصلی حفظ و از مسیر LWW می‌گذرد (قبلاً fw([]) بود = هر push همه را
    // نگه می‌داشت و توکنِ کهنهٔ ابر روی توکنِ تازهٔ محلی می‌نشست)
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.googleConnection.upsert({ where: { studentId: String(x.studentId) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudent(p.gconnections as Record<string, unknown>[]), luGconn, 'gconnections'))

  await up('conversations', (x: Record<string, unknown>) => {
    if (!x.id) return Promise.resolve()
    const data = {
      studentId: S(x.studentId), teacherId: S(x.teacherId), chatId: S(x.chatId),
      role: S(x.role) ?? 'user', mode: S(x.mode) ?? 'tutor', content: String(x.content),
      at: toDate(x.at) ?? new Date(),
    }
    // مرحلهٔ ۱۷ ممیزی — echo با مُهر now دیگر LWW را فریب نمی‌دهد
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.aIConversation.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(p.conversations as Record<string, unknown>[], luConvs, 'conversations'))

  // مرحلهٔ ۱۷ ممیزی — تاریخچهٔ تحویل مجدد: append-only؛ echoِ موجود هیچ
  // فیلدی را بازنویسی نمی‌کند (update خالی) تا مُهرِ اولین تحویل بماند
  await up('subHistory', (h: Record<string, unknown>) => {
    if (!h.id || !h.taskId) return Promise.resolve()
    const data = {
      taskId: String(h.taskId), attemptNo: N(h.attemptNo) ?? 1, note: S(h.note),
      fileName: S(h.fileName), filePath: S(h.filePath), driveLink: S(h.driveLink),
      audioName: S(h.audioName), createdAt: toDate(h.createdAt) ?? new Date(),
    }
    return db.submissionHistory.upsert({ where: { id: String(h.id) }, update: {}, create: { id: String(h.id), ...data } })
  }, await onlyNew(await fw(await fkTask(p.subHistory as Record<string, unknown>[]), [], 'subHistory'),
    (ids) => db.submissionHistory.findMany({ where: { id: { in: ids } }, select: { id: true } })))

  // کارهای AI: append-only با همان الگو — رکورد موجود دست‌نخورده می‌ماند
  await up('aiJobs', (j: Record<string, unknown>) => {
    if (!j.id || !j.kind || j.prompt == null) return Promise.resolve()
    const data = {
      teacherId: S(j.teacherId), studentId: S(j.studentId), chatId: S(j.chatId),
      kind: String(j.kind), prompt: String(j.prompt), output: S(j.output),
      status: S(j.status) ?? 'pending', action: S(j.action), applied: S(j.applied),
      cost: N(j.cost) ?? 1, error: S(j.error), durationMs: N(j.durationMs),
      retries: N(j.retries) ?? 0, tokensIn: N(j.tokensIn), tokensOut: N(j.tokensOut),
      feedback: N(j.feedback), at: toDate(j.at) ?? new Date(),
    }
    return db.aIJob.upsert({ where: { id: String(j.id) }, update: {}, create: { id: String(j.id), ...data } })
  }, await onlyNew(await fw(p.aiJobs as Record<string, unknown>[], [], 'aiJobs'),
    (ids) => db.aIJob.findMany({ where: { id: { in: ids } }, select: { id: true } })))

  // آپدیت بزرگ — تیکت‌ها: LWW با updatedAt + فیلتر سنگ‌مزار
  await up('tickets', (x: Record<string, unknown>) => {
    if (!x.id) return Promise.resolve()
    const data = {
      studentId: S(x.studentId), chatId: S(x.chatId), name: S(x.name),
      subject: S(x.subject) ?? 'other', urgency: S(x.urgency) ?? 'normal',
      importance: S(x.importance) ?? 'medium', priority: S(x.priority) ?? 'P3',
      status: S(x.status) ?? 'open', message: String(x.message ?? ''),
      reply: S(x.reply), repliedAt: toDate(x.repliedAt),
      createdAt: toDate(x.createdAt) ?? new Date(),
      updatedAt: toDate(x.updatedAt) ?? new Date(),
      lastActivityAt: toDate(x.lastActivityAt) ?? new Date(),
    }
    return db.ticket.upsert({ where: { id: String(x.id) }, update: data, create: { id: String(x.id), ...data } })
  }, await fw(p.tickets as Record<string, unknown>[], luTickets, 'tickets'))

  // ——— دور ۴۰ — نظرسنجی‌های ثبت‌نام دوره: LWW با updatedAt + دفاع والد ———
  // ربات (نمونهٔ ابر) پاسخ‌ها را ثبت می‌کند؛ بدون این بلوک گزارش نظرسنجی روی
  // نمونهٔ پنل همیشه خالی می‌ماند و «کلیدِ answeredAt» نمونه‌ها واگرا می‌شد.
  await up('surveys', (x: Record<string, unknown>) => {
    if (!x.id || !x.studentId) return Promise.resolve()
    const data = {
      studentId: String(x.studentId),
      context: S(x.context) ?? 'group',
      refId: S(x.refId),
      refTitle: S(x.refTitle),
      rating: N(x.rating),
      comment: S(x.comment),
      answeredAt: toDate(x.answeredAt),
      createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // مُهر نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی LWW را فریب می‌داد
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.courseSurvey.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudent(p.surveys as Record<string, unknown>[]), luSurveys, 'surveys'))

  await up('teachers', (x: Record<string, unknown>) => {
    // ردیف کامل (نسخهٔ ۱۵): تغییر رمز/نقش/دسترسی‌ها هم بین دو نمونه می‌رود
    const data = {
      name: String(x.name), passwordHash: String(x.passwordHash),
      role: S(x.role) ?? 'owner', orgId: S(x.orgId), permissions: S(x.permissions),
      createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۲۰ — مُهر نویسندهٔ اصلی مثل بقیهٔ جدول‌ها: بدون این، echo با مُهر now
    // محلی تازه‌تر از نسخهٔ واقعی دیده می‌شد و بازگردانی رمز را برمی‌گرداند
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.teacher.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(p.teachers as Record<string, unknown>[], luTeachers, 'teachers'))

  // ——— نظرسنجی جلسات + منابع + پیام‌های زمان‌دار — دور ۱: قبلاً اصلاً سینک نمی‌شدند ———
  await up('sfeedbacks', (x: Record<string, unknown>) => {
    if (!x.id || !x.sessionId) return Promise.resolve()
    const data = {
      sessionId: String(x.sessionId), rating: N(x.rating) ?? 0, comment: S(x.comment),
      createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — حفظ مُهرِ زمان نویسندهٔ اصلی (توضیح بالا)
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.sessionFeedback.upsert({ where: { sessionId: String(x.sessionId) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkFilter(p.sfeedbacks as Record<string, unknown>[], 'sessionId', {
    payload: p.sessions as Record<string, unknown>[], db: (ids) => db.session.findMany({ where: { id: { in: ids } }, select: { id: true } }), tomb: 'sessions',
  }), luSfeedbacks, 'sfeedbacks'))

  await up('resources', (x: Record<string, unknown>) => {
    if (!x.id || !x.filePath) return Promise.resolve()
    const data = {
      title: String(x.title), description: S(x.description), tags: S(x.tags),
      fileName: String(x.fileName ?? ''), filePath: String(x.filePath), sizeBytes: N(x.sizeBytes) ?? 0,
      createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.resource.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(p.resources as Record<string, unknown>[], luResources, 'resources'))

  await up('scheduled', (x: Record<string, unknown>) => {
    if (!x.id || !x.text) return Promise.resolve()
    const data = {
      subject: S(x.subject), text: String(x.text), at: toDate(x.at) ?? new Date(),
      target: S(x.target) ?? 'all', studentId: S(x.studentId), level: S(x.level),
      sentAt: toDate(x.sentAt), sentCount: N(x.sentCount) ?? 0,
      createdAt: toDate(x.createdAt) ?? new Date(),
    }
    // دور ۳ — مُهرِ زمانِ نویسندهٔ اصلی حفظ می‌شود؛ وگرنه echo با مُهرِ now محلی
    // تازه‌تر از نسخهٔ واقعی دیده می‌شد و LWW را فریب می‌داد.
    const uAt = toDate(x.updatedAt) ?? new Date()
    return db.scheduledMessage.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
  }, await fw(await fkStudentOpt(p.scheduled as Record<string, unknown>[]), luScheduled, 'scheduled'))

  // ——— دور ۳۵+۳۶: گفتگوی استاد↔شاگرد — ریپلای و نگاشت‌های تلگرام هم می‌روند ———
  // دور ۳۶ — ردیف ریپلای ممکن است در همان chunk بعد از والدش بیاید یا قبلش؛
  // FK خود‌ارجاع است، پس اگر replyToId هنوز نرسیده، اولین تلاش می‌شکند و
  // بعد از ingest کل، دوباره تلاش می‌شود (retry pass پایین همین تابع).
  const chatReplyPending: Record<string, unknown>[] = []
  const chatRowData = (x: Record<string, unknown>) => ({
    studentId: String(x.studentId), sender: String(x.sender ?? 'student'),
    body: String(x.body ?? ''), kind: String(x.kind ?? 'text'),
    fileId: S(x.fileId), fileName: S(x.fileName), mime: S(x.mime),
    fromRole: String(x.fromRole ?? 's'), delivered: Boolean(x.delivered ?? true),
    readByTeacher: Boolean(x.readByTeacher ?? false), readByStudent: Boolean(x.readByStudent ?? false),
    readAt: toDate(x.readAt),
    replyToId: S(x.replyToId),
    tgMsgIdTeacher: x.tgMsgIdTeacher != null ? BigInt(String(x.tgMsgIdTeacher)) : null,
    tgMsgIdStudent: x.tgMsgIdStudent != null ? BigInt(String(x.tgMsgIdStudent)) : null,
    // دور ۳۷ — کلید ویرایش پیام
    srcMsgId: x.srcMsgId != null ? BigInt(String(x.srcMsgId)) : null,
    srcChatId: S(x.srcChatId),
    createdAt: toDate(x.createdAt) ?? new Date(),
  })
  await up('chatMsgs', async (x: Record<string, unknown>) => {
    if (!x.id || !x.studentId) return
    const data = chatRowData(x)
    const uAt = toDate(x.updatedAt) ?? new Date()
    try {
      await db.chatMessage.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
    } catch (e) {
      // دور ۳۶ — ردیفِ ریپلای وقتی والدش هنوز ننشسته شکست می‌خورد (FK خود‌ارجاع).
      // برای پاساژ دوم نگه داشته می‌شود؛ در `up` هم به‌عنوان failure ثبت می‌شود.
      const code = (e as { code?: string })?.code
      if (code === 'P2003' && S(x.replyToId)) chatReplyPending.push(x)
      else throw e
    }
  }, await fw(await fkStudent(p.chatMsgs as Record<string, unknown>[]), luChatMsgs, 'chatMsgs'))
  // دور ۳۶ — پاساژ دوباره: ردیف‌هایی که برای FK ریپلای شکست خوردند (چون والد
  // هنوز اعمال نشده بود) حالا که همهٔ ردیف‌ها نشسته‌اند، دوباره می‌روند.
  for (const x of chatReplyPending) {
    if (!x.id || !x.studentId) continue
    try {
      const data = chatRowData(x)
      const uAt = toDate(x.updatedAt) ?? new Date()
      await db.chatMessage.upsert({ where: { id: String(x.id) }, update: { ...data, updatedAt: uAt }, create: { id: String(x.id), ...data, updatedAt: uAt } })
      // دور ۳۷ — دوچندان نمی‌شماریم: `up` همین ردیف را قبلاً به‌عنوان
      // «رد شده» ثبت کرده بود؛ موفقیتِ پاساژ دوم فقط همان یک عدد را پر می‌کند.
      // (قبلاً st.chatMsgs++ اضافه می‌زد و گزارش sync را خراب می‌کرد.)
    } catch { /* همان شکست قبلی — در push بعدی دوباره می‌آید */ }
  }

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
      } catch (e) {
        // دور ۲۳ (P1-8): تنظیمِ رد‌شده هم در failures می‌آید
        if (failures.length < 50) {
          failures.push({ table: 'settings', id: String(r.key), error: String(e instanceof Error ? e.message : e).slice(0, 80) })
        }
      }
    }
    if (st.settings > 0) clearSettingsCache()
  }

  return { stats: st, failures }
}

// ————————— آدرس مقصد و رمز —————————

/** آدرس نمونهٔ دیگر — نمونهٔ اصلی→ابر و ابر→اصلی
 *  مرحلهٔ ۱۸ ممیزی — fail-closed: fallback به URL سندباکس هاردکد حذف شد؛
 *  قبلاً ابرِ بدون relayUrl به یک آدرس preview مرده push می‌زد و خطای
 *  شبکه در syncLastError جمع می‌شد بی‌آنکه کسی بدردش بخورد. حالا اگر
 *  تنظیمِ صریح نیست، سینک بی‌صدا خاموش می‌ماند (با هشدار یک‌باره در لاگ).
 *  مسیر اصلی همچنان به DEFAULT_PUBLIC_BASE_URL (آدرس واقعی دیپلوی) fallback
 *  می‌کند — آن URL در src/lib/public-url.ts نگه داشته می‌شود و به دیپلوی
 *  جاری تعلق دارد نه یک سندباکس قدیمی. */
let relayFailClosedWarned = false
async function peerUrl(): Promise<string | null> {
  if (process.env.TELEGRAM_POLL_DISABLED === '1') {
    const t = await getSetting<{ relayUrl?: string | null }>('telegram')
    const url = String(t?.relayUrl ?? '').trim()
    if (!/^https?:\/\//i.test(url)) {
      if (!relayFailClosedWarned) {
        relayFailClosedWarned = true
        console.warn('[sync] relayUrl تنظیم نشده — push ابر به همتا fail-closed غیرفعال است (در تنظیمات تلگرام relayUrl را بگذارید)')
      }
      return null
    }
    return url.replace(/\/+$/, '')
  }
  const base = (await getSetting<string | null>('publicBaseUrl')) || ''
  const eff = base.trim() || DEFAULT_PUBLIC_BASE_URL
  return /^https?:\/\//i.test(eff) ? eff.replace(/\/+$/, '') : null
}

async function syncSecret(): Promise<string | null> {
  const t = await getSetting<{ webhookSecret?: string | null }>('telegram')
  return t?.webhookSecret || null
}

// ————————— دور ۲۳ (P1-7): احراز هویت امضادار push سینک —————————
// قبلاً کل مسیر فقط مقایسهٔ رشته‌ای x-sync-secret بود (قابل replay، قابل
// حدس از رازهای بکاپ قدیمی). حالا فرستنده بدنه را با HMAC-SHA256 امضا
// می‌کند + timestamp + nonce؛ گیرنده امضا را constant-time چک می‌کند،
// بازهٔ زمانی را می‌سنجد و nonce تکراری را رد می‌کند.

/** سقف حجم بدنهٔ push (پیش‌فرض ۸MiB — با env DK_SYNC_MAX_BYTES قابل تنظیم).
 *  مرحلهٔ ۱۸ ممیزی — باید زیرِ آستانهٔ برشِ بدنهٔ زیرساخت (~۱۰MiB؛ بالاتر،
 *  request.text() ناتمام می‌ماند و JSON.parse خطای 500 می‌دهد) باشد تا بدنهٔ
 *  بزرگ پاسخ 413 تمیز بگیرد نه 500 مبهم. فرستندهٔ هم‌نسخه با همین سقف chunk می‌فرستد. */
export function syncMaxBodyBytes(): number {
  const v = Number(process.env.DK_SYNC_MAX_BYTES)
  return Number.isFinite(v) && v > 0 ? v : 8 * 1024 * 1024
}

/**
 * کلید اختصاصی امضای سینک — دیگر از webhookSecret (راز دو-کاربردِ لو رفته)
 * مشتق نمی‌شود:
 *  ۱) env DK_SYNC_SECRET (کنترل صریح اپراتور)
 *  ۲) مشتقِ domain-separated از dk_session_secret — همان رازی که کوکی استاد را
 *     امضا می‌کند، بین دو نمونه با سینک همگراست و از دور ۲۳ به بعد در بکاپ نیست.
 */
async function syncAuthKey(): Promise<string | null> {
  const env = (process.env.DK_SYNC_SECRET || '').trim()
  if (env) return env
  try {
    const s = await getSetting<{ v?: string }>('dk_session_secret')
    if (s?.v && s.v.length >= 32) return createHmac('sha256', s.v).update('dk-sync-v1').digest('hex')
  } catch { /* دیتابیس لحظه‌ای در دسترس نیست — گیرنده بی‌کلید را رد می‌کند */ }
  return null
}

/** امضای بدنهٔ push — `${timestamp}.${nonce}.${body}` با HMAC-SHA256 */
function computeSyncSignature(key: string, timestamp: string, nonce: string, body: string): string {
  return createHmac('sha256', key).update(`${timestamp}.${nonce}.${body}`).digest('hex')
}

function safeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false
  try {
    return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))
  } catch {
    return false
  }
}

/** nonceهای دیده‌شده — ضد replay (۱۵ دقیقه حافظه، حداکثر ۵۰۰۰ ورودی) */
const seenNonces = new Map<string, number>()
const NONCE_TTL_MS = 15 * 60_000

let legacyAuthWarned = false

/**
 * اعتبارسنجی درخواست push — null یعنی معتبر؛ رشته یعنی کد خطا (401/413).
 *  • مسیر امین: x-sync-signature + x-sync-timestamp + x-sync-nonce
 *  • مسیر قدیمی: x-sync-secret (مقایسهٔ constant-time) — فقط برای گذارِ نسخه‌؛
 *    با env DK_SYNC_ALLOW_LEGACY=0 بسته می‌شود.
 */
export async function verifySyncPushAuth(request: Request, rawBody: string): Promise<string | null> {
  const sig = request.headers.get('x-sync-signature') || ''
  const ts = request.headers.get('x-sync-timestamp') || ''
  const nonce = request.headers.get('x-sync-nonce') || ''
  if (sig) {
    const key = await syncAuthKey()
    if (!key) return 'no-key'
    const tsNum = Number(ts)
    if (!ts || !Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > 10 * 60_000) return 'stale-timestamp'
    if (!/^[0-9a-f]{8,64}$/i.test(nonce)) return 'bad-nonce'
    const expect = computeSyncSignature(key, ts, nonce, rawBody)
    if (!safeHexEqual(sig, expect)) return 'bad-signature'
    // ضد replay: هر nonce فقط یک‌بار پذیرفته می‌شود
    const k = `${ts}:${nonce}`
    const now = Date.now()
    if (seenNonces.has(k)) return 'replayed'
    seenNonces.set(k, now)
    if (seenNonces.size > 5000) {
      for (const [kk, t] of seenNonces) if (now - t > NONCE_TTL_MS) seenNonces.delete(kk)
    }
    return null
  }
  // مسیر قدیمی — گذار: تا وقتی DK_SYNC_ALLOW_LEGACY=0 نشده و webhookSecret هنوز
  // چرخش نیامده، پوش‌های نسخهٔ قدیمیِ همتا رد نمی‌شوند (سینک نمی‌میرد).
  if (process.env.DK_SYNC_ALLOW_LEGACY === '0') return 'legacy-disabled'
  const t = await getSetting<{ webhookSecret?: string | null }>('telegram')
  const provided = request.headers.get('x-sync-secret') || ''
  if (!t?.webhookSecret || !safeHexEqual(provided, t.webhookSecret)) return 'unauthorized'
  if (!legacyAuthWarned) {
    legacyAuthWarned = true
    console.warn('[sync] push با راز قدیمی (بدون امضا) پذیرفته شد — پس از ارتقای هر دو نمونه و چرخش webhookSecret، با DK_SYNC_ALLOW_LEGACY=0 این مسیر را ببند')
  }
  return null
}

/** ساخت هدرهای امضای فرستنده — به همراه راز قدیمی برای سازگاری با همتای هنوز-قدیمی */
export async function buildSyncAuthHeaders(rawBody: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = {}
  const key = await syncAuthKey()
  if (key) {
    const ts = String(Date.now())
    const nonce = randomBytes(16).toString('hex')
    headers['x-sync-timestamp'] = ts
    headers['x-sync-nonce'] = nonce
    headers['x-sync-signature'] = computeSyncSignature(key, ts, nonce, rawBody)
  }
  // راز قدیمی برای همتای نسخهٔ قبل (فقط x-sync-secret را می‌شناسد)
  const legacy = await syncSecret()
  if (legacy) headers['x-sync-secret'] = legacy
  return headers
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
  /** مرحلهٔ ۱۸ ممیزی — رکوردهای ردشدهٔ آخرین apply (۰ = تمیز) */
  lastApplyFailures: number
}

export async function syncStatusInfo(): Promise<SyncStatus & { lastPushAt: number | null }> {
  const [lastPushAt, lastPullAt, lastError, pushed, pulled, applyFails] = await Promise.all([
    getSetting<number>('syncLastPushAt'),
    getSetting<number>('syncLastPullAt'),
    getSetting<string | null>('syncLastError'),
    getSetting<number>('syncPushedCount'),
    getSetting<number>('syncPulledCount'),
    getSetting<number>('syncLastApplyFailures'),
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
    // مرحلهٔ ۱۸ ممیزی — خطاهای applyِ آخرین pull در پنل وضعیت دیده می‌شود
    lastApplyFailures: applyFails ?? 0,
  }
}

// ————————— بیکن: هر ۱۵ ثانیه —————————

let beaconTimer: ReturnType<typeof setInterval> | null = null
let beaconBusy = false
let lastPushedFp: string | null = null
// دور ۱: تا محاسبهٔ خط‌پایه تمام نشده، tick چیزی نمی‌فرستد — وگرنه هر restart
// با «فول‌پوشِ کل دیتابیس» شروع می‌شد و نمونهٔ تازه تنظیمات نمونهٔ دیگر را بازنویسی می‌کرد.
let baselineReady = false
let pushCount = 0
let pullCount = 0
// دور ۶ — کجی ساعت همتا (میلی‌ثانیه؛ مثبت = ساعت همتا جلوتر از ما):
// از مُهرِ HTTP Date پاسخِ push تخمین زده می‌شود (EMA برای جمع‌کردن نوسان
// شبکه). در LWW از مُهرِ ردیف‌های ورودی کم می‌شود تا نمونه‌ای که ساعتش
// جلوتر است به‌خاطر ساعتِش «تازه‌تر» دیده نشود.
let peerOffsetMs: number | null = null

async function beaconTick(): Promise<void> {
  if (beaconBusy) return
  beaconBusy = true
  const prevPushedFp = lastPushedFp
  try {
    if (!baselineReady) return // هنوز خط‌پایه نیست — چیزی نفرست
    const fp = await dataFingerprint()
    lastSeenFp = fp
    if (fp === lastPushedFp) return // تغییری نیست (یا فقط دادهٔ دریافتی اعمال شده)
    const peer = await peerUrl()
    if (!peer) return
    const payload = await buildSyncPayload(fp)
    // دور ۲۳ (P1-7): بدنه یک‌بار ساخته و همان برای امضا و ارسال استفاده می‌شود —
    // امضا روی رشتهٔ دقیقِ ارسالی است، نه رشته‌ای دیگر
    const bodyStr = JSON.stringify(payload)
    // مرحلهٔ ۱۸ ممیزی — سقف سایز: payload کامل DB بی‌سقف بود؛ بزرگ‌تر از سقف
    // گیرنده ۴۱۳ می‌گیرد و سینک می‌مرد. حالا chunk می‌شود: پایه (والدها +
    // تنظیمات + سنگ‌مزارها) بعد جدول‌های فرزند تکه‌تکه — همه با همان امضا.
    const maxBytes = syncMaxBodyBytes()
    if (Buffer.byteLength(bodyStr) > maxBytes) {
      const chunks = buildSyncChunks(payload, maxBytes)
      for (let i = 0; i < chunks.length; i++) {
        const cStr = JSON.stringify(chunks[i])
        const cHeaders = await buildSyncAuthHeaders(cStr)
        const cRes = await fetch(`${peer}/api/sync/push`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...cHeaders },
          body: cStr,
          signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
          cache: 'no-store',
        })
        if (!cRes.ok) throw new Error(`chunk ${i + 1}/${chunks.length}: ${cRes.status}`)
        // کجی ساعت همتا از Date آخرین chunk هم جمع می‌شود (همان EMA مسیر عادی)
        const cd = cRes.headers.get('date')
        if (cd) {
          const off = Date.parse(cd) - Date.now()
          peerOffsetMs = peerOffsetMs == null ? Math.round(off) : Math.round(peerOffsetMs * 0.7 + off * 0.3)
        }
      }
      // همهٔ chunkها رفتند — anti-echo با fpِ نهایی (منطق پایین همان مسیر ok)
      if (lastPushedFp === prevPushedFp) lastPushedFp = fp
      pushCount++
      await setSetting('syncLastPushAt', Date.now())
      await setSetting('syncPushedCount', pushCount)
      if (await getSetting<string | null>('syncLastError')) await setSetting('syncLastError', null)
      return
    }
    const authHeaders = await buildSyncAuthHeaders(bodyStr)
    const res = await fetch(`${peer}/api/sync/push`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeaders },
      body: bodyStr,
      signal: AbortSignal.timeout(SYNC_TIMEOUT_MS),
      cache: 'no-store',
    })
    if (res.ok) {
      // دور ۶ — کجی ساعت همتا: مُهرِ Date پاسخ ≈ «اکنونِ» همتا. اختلاف با
      // EMA جمع می‌شود (نوسان شبکه را خنثی می‌کند) و فقط از >۱ ثانیه اعمال
      // می‌شود. نمونهٔ دیگر همین کار را با علامت معکوس برای مُهرهای ما می‌کند
      // — پس جبران دو طرفه و همگام است.
      const d = res.headers.get('date')
      if (d) {
        const off = Date.parse(d) - Date.now()
        peerOffsetMs = peerOffsetMs == null ? Math.round(off) : Math.round(peerOffsetMs * 0.7 + off * 0.3)
        if (Math.abs(peerOffsetMs) > 1_000) {
          console.warn(`[sync] کجی ساعت همتا ${peerOffsetMs}ms — مُهرهای ورودی جبران می‌شوند`)
        }
      }
      // ضد-نشر: اگر همزمان pushِ دریافتی اثر انگشت را «دیده‌شده» علامت زده،
      // آن را با مقدار قدیمی بازنویسی نکن — وگرنه یک push اضافی رخ می‌دهد
      if (lastPushedFp === prevPushedFp) lastPushedFp = fp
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

// ————— مرحلهٔ ۱۸ ممیزی — chunking payload بزرگ —————
// جدول‌های والد که فیلترهای FK فرزندان به آنها ارجاع می‌دهند اول می‌روند
const CHUNK_ANCHOR_TABLES = ['students', 'sessions', 'tasks', 'groups', 'exams', 'handouts'] as const
// بقیهٔ جدول‌های ردیفی payload (به جز anchors و скаیرها)
const CHUNK_ROW_TABLES = [
  'items', 'submissions', 'attachments', 'templates', 'edits', 'payments', 'packages',
  'expenses', 'questions', 'attempts', 'grades', 'vocab', 'handoutAssignments',
  'dailyTexts', 'waitlist', 'members', 'notes', 'todos', 'gconnections',
  'conversations', 'subHistory', 'aiJobs', 'tickets', 'teachers', 'sfeedbacks',
  'resources', 'scheduled', 'chatMsgs',
  // دور ۴۰ — نظرسنجی‌ها هم در چانک‌ها بروند؛ بدون آن چانکر هرگز نمی‌فرستد
  'surveys',
] as const

/** payload را به chunkهای زیرِ سقف می‌شکند: chunk اول والدها + تنظیمات +
 *  سنگ‌مزارها؛ بعد هر جدول فرزند تکه‌تکه؛ chunk آخر chunkFinal=true دارد.
 *  گیرنده chunkها را به‌ترتیب اعمال می‌کند و فقط روی chunk آخر fp را «دیده‌شده» می‌زند. */
export function buildSyncChunks(payload: SyncPayload, maxBytes: number): SyncPayload[] {
  const base: SyncPayload = {
    ...payload,
    chunkFinal: false,
    students: [], sessions: [], tasks: [], groups: [], exams: [], handouts: [],
    settings: payload.settings, tombs: payload.tombs,
  } as unknown as SyncPayload
  const rec = (x: unknown): Record<string, unknown> => (x ?? {}) as Record<string, unknown>
  const rowOf = (k: string): unknown[] => { const v = rec(payload)[k]; return Array.isArray(v) ? v : [] }
  const setRow = (obj: SyncPayload, k: string, v: unknown[]) => { rec(obj)[k] = v }
  const chunks: SyncPayload[] = []
  const head = { v: payload.v, from: payload.from, fromId: payload.fromId, fp: payload.fp }
  // — پاس ۱: anchorها (هر کدام اگر خودشان بزرگ‌اند تکه می‌شوند) —
  let cur: SyncPayload | null = { ...head, chunkFinal: false, students: [], sessions: [], tasks: [], groups: [], exams: [], handouts: [], settings: payload.settings, tombs: payload.tombs } as unknown as SyncPayload
  let curBytes = Buffer.byteLength(JSON.stringify(cur))
  const flush = () => { if (cur) { chunks.push(cur); cur = null; curBytes = 0 } }
  const put = (k: string, rows: unknown[]) => {
    if (rows.length === 0) return
    const one = Buffer.byteLength(JSON.stringify(rows[0])) + 8
    for (let i = 0; i < rows.length;) {
      const take = Math.max(1, Math.min(rows.length - i, Math.floor((maxBytes * 0.9 - curBytes) / Math.max(one, 1))))
      const slice = rows.slice(i, i + take)
      const addBytes = Buffer.byteLength(JSON.stringify(slice))
      if (cur && curBytes + addBytes > maxBytes * 0.9 && curBytes > 0) flush()
      if (!cur) {
        cur = { ...head, chunkFinal: false, students: [], sessions: [], tasks: [], groups: [], exams: [], handouts: [] } as unknown as SyncPayload
        curBytes = Buffer.byteLength(JSON.stringify(cur))
      }
      const prevArr = rec(cur)[k]
      const prev = Array.isArray(prevArr) ? prevArr : []
      setRow(cur, k, [...prev, ...slice])
      curBytes += addBytes
      i += take
    }
  }
  for (const k of CHUNK_ANCHOR_TABLES) put(k, rowOf(k))
  for (const k of CHUNK_ROW_TABLES) put(k, rowOf(k))
  flush()
  if (chunks.length > 0) chunks[chunks.length - 1].chunkFinal = true
  return chunks
}

/** دریافتِ push از نمونهٔ دیگر — از مسیر /api/sync/push صدا می‌شود */
export async function ingestSyncPush(payload: SyncPayload, opts?: { chunkFinal?: boolean }): Promise<{ ok: boolean; stats?: SyncApplyStats; error?: string; failed?: SyncFailure[] }> {
  const secret = await syncSecret()
  if (!secret) return { ok: false, error: 'no-secret' }
  try {
    // مرحلهٔ ۱۸ ممیزی — payloadهای chunkشده: فقط chunk آخر fp را «دیده‌شده»
    // می‌زند؛ chunkهای میانی فقط اعمال می‌شوند (بدنهٔ پایین همان مسیر ok است
    // ولی bookkeeping اثرانگشت برای آخرین chunk معنا دارد)
    const finalChunk = opts?.chunkFinal ?? payload.chunkFinal !== false
    // دور ۱: خود-پوشی (publicBaseUrl به همین نمونه برمی‌گردد) — کل دیتابیس به خودش
    // نمی‌چرخد؛ فقط «دیده‌شده» علامت می‌خورد تا بیکن آرام بماند.
    // دور ۱۲ — نجاتِ برخورد شناسه: seed می‌تواند instanceId سندباکس را به نمونهٔ ابر
    // برساند؛ آن‌وقت گاردِ بالا همهٔ پوش‌های همتا را «خود-پوشی» می‌پنداشت و سینک
    // دو-جهته بی هیچ خطایی می‌مرد. خود-پوشیِ واقعی اثرانگشتِ یکسان دارد (payload همین
    // الان از همین DB ساخته شده)؛ fp متفاوت یعنی فرستنده همتاست — اعمال می‌شود.
    const myId = await getInstanceId()
    if (payload.fromId && payload.fromId === myId) {
      const myFp = await dataFingerprint()
      if (!payload.fp || payload.fp === myFp) {
        lastSeenFp = myFp
        lastPushedFp = myFp
        return { ok: true, stats: {} }
      }
      console.warn(
        '[sync] برخورد instanceId تشخیص داده شد (seed کپی‌شده؟) — payload با fp متفاوت به‌عنوان همتا اعمال می‌شود'
      )
    }
    // دور ۵ — زنگ خطر همتای قدیمی: payload با نسخهٔ v<15 یعنی نمونهٔ مقابل
    // هنوز بیلد قدیمی دارد (updatedAt را در upsert bump می‌کند و فیلدهای
    // «ردیف کامل» را نمی‌شناسد) — echoهایش می‌توانند دادهٔ محلی را برگردانند.
    // LWW سخت‌گیرانه (فقط «>») جلوی مُهرِ مساوی را می‌گیرد؛ مُهرِ bump شده را
    // فقط به‌روزرسانیِ همتا می‌بندد — این لاگ ردیابی را ممکن می‌کند.
    if (payload.v != null && payload.v < 15) {
      console.warn(`[sync] هشدار: payload از بیلد قدیمی دریافت شد (v${payload.v} < 15) — ممکن است echo داده برگرداند`)
    }
    // دور ۱: نوشتن محلیِ هم‌زمان با apply نباید «دیده‌شده» علامت بخورد؛
    // fp قبل از apply گرفته می‌شود — اگر پس از apply fp برابر با fp فرستندهٔ payload
    // باشد یعنی تغییر محلیِ جدیدی نرسیده و می‌توان «دیده‌شده» گذاشت.
    const fpBefore = finalChunk ? await dataFingerprint() : null
    const { stats, failures } = await applySyncPayload(payload)
    pullCount++
    await setSetting('syncLastPullAt', Date.now())
    await setSetting('syncPulledCount', pullCount)
    // دور ۲۳ (P1-8): اگر حتی یک رکورد هم اعمال نشده باشد، ACK موفق نمی‌فرستیم —
    // فرستنده در تلاش بعدی دوباره می‌فرستد و خطا در پنل دیده می‌شود.
    if (failures.length > 0) {
      const msg = `partial-apply: ${failures.length}+ رکورد رد شد (${failures.slice(0, 3).map((f) => `${f.table}/${f.id}:${f.error}`).join(' | ')})`
      try {
        await setSetting('syncLastError', msg.slice(0, 200))
        // مرحلهٔ ۱۸ ممیزی — شمارشِ خطاهای apply هم در sync status می‌آید
        await setSetting('syncLastApplyFailures', failures.length)
      } catch { /* ignore */ }
      return { ok: false, error: 'partial-apply', stats, failed: failures.slice(0, 20) }
    }
    if (await getSetting<number | null>('syncLastApplyFailures') != null) {
      try { await setSetting('syncLastApplyFailures', 0) } catch { /* ignore */ }
    }
    if (!finalChunk) return { ok: true, stats }
    // ضد-اِکو: اثر انگشت پس از اعمال «دیده‌شده» است — خودمان دوباره نمی‌فرستیم.
    // اگر حین اعمال، تغییر محلیِ جدیدی رسیده باشد fp بعدی فرق می‌کند و push می‌شود.
    const fp = await dataFingerprint()
    lastSeenFp = fp
    lastPushedFp = fpBefore === payload.fp ? fp : (fpBefore ?? fp)
    return { ok: true, stats }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    try { await setSetting('syncLastError', msg.slice(0, 200)) } catch { /* ignore */ }
    return { ok: false, error: msg }
  }
}

/** شروع بیکن — از instrumentation؛ هر دو نمونه اجرایش می‌کنند */
// گارد روی globalThis: هات-ریلود Next نسخهٔ تازهٔ ماژول می‌سازد؛ بدون این،
// دو بازهٔ ۵ ثانیه‌ای موازی بالا می‌آیند و push دوبل می‌شود
const gBeacon = globalThis as unknown as { __dkSyncBeaconTimer?: ReturnType<typeof setInterval> | null }
export function startSyncBeacon(): void {
  if (beaconTimer || gBeacon.__dkSyncBeaconTimer) return
  // دور ۱: خط‌پایه بلافاصله ساخته می‌شود؛ تا آن‌وقت هیچ push نمی‌رود.
  // قبلاً خط‌پایه ۲۵ ثانیه بعد از interval می‌آمد → هر restart یک فول‌پوش می‌زد.
  void (async () => {
    try {
      lastPushedFp = await dataFingerprint()
      lastSeenFp = lastPushedFp
    } catch { /* بیکن بعداً دوباره می‌کوشد */ }
    baselineReady = true
  })()
  beaconTimer = setInterval(() => {
    void beaconTick()
  }, SYNC_INTERVAL_MS)
  gBeacon.__dkSyncBeaconTimer = beaconTimer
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
