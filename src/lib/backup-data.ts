import { db } from '@/lib/db'

/**
 * ساخت payload بکاپ کامل — مشترک بین مسیر /api/backup و بکاپ خودکار شبانه.
 * همهٔ تاریخ‌ها ISO می‌شوند تا فایل JSON قابل انتقال باشد.
 *
 * دور ۲۳ (ممیزی سوم — P0-1): بکاپ دیگر هرگز «راز» ندارد:
 *  • رکورد شاگرد با allowlist صریح فیلدها صادر می‌شود — token/parentToken حذف شد.
 *    (توکن‌های شاگرد/والد با ۲۵۶ بیتِ تازه هنگام Import بازسازی می‌شوند.)
 *  • تنظیمات حساس (تلگرام/SMTP/درایو/راز نشست/کد راه‌اندازی/Push/AI) از خروجی
 *    حذف می‌شوند — بعد از Restore باید فقط این‌ها دوباره در پنل وارد شوند.
 *  دلیل: قبلاً هر کاربر واردشده (حتی فقط‌خواندن) می‌توانست کل رازها را
 *  با یک GET بکاپ بیرون بکشد.
 */

/** کلیدهای تنظیم که هرگز در بکاپ صادر/دریافت نمی‌شوند (راز یا دادهٔ زندهٔ نمونه) */
const SENSITIVE_SETTING_KEYS = new Set([
  'telegram',          // توکن ربات (رمزشده) + webhookSecret + encKey + relayUrl
  'telegramSeenChats', // گفتگوهای دیده‌شدهٔ این نمونه
  'smtp',              // رمز ایمیل
  'drive',             // توکن‌های OAuth گوگل
  'dk_session_secret', // راز امضای کوکی استاد
  'dk_setup_code',     // کد راه‌اندازی اولیه
  'botPinHash',        // هش PIN ربات
  'vapidKeys',         // کلید خصوصی Web Push
  'aiFallbackKeys',    // کلیدهای AI
  'instanceId',         // شناسهٔ یکتای هر نمونه — سینک نمی‌شود، بکاپ هم نباید
])

/** الگوی احتیاطی: کلیدی که اسمش راز‌مانند است هرگز صادر نمی‌شود */
const SENSITIVE_SETTING_KEY_RE = /secret|token|password|passwd|pin\b|enc[_-]?key|api[_-]?key|credential|webhook|private[_-]?key/i

/** آیا این کلید تنظیم حساس است؟ (برای بکاپ و Import مشترک) */
export function isSensitiveSettingKey(key: string): boolean {
  return SENSITIVE_SETTING_KEYS.has(key) || SENSITIVE_SETTING_KEY_RE.test(key)
}

/** فیلدهای مجازِ رکورد شاگرد در بکاپ — هر چیز بیرون این فهرست (مثل توکن‌ها) حذف می‌شود */
const STUDENT_BACKUP_FIELDS = [
  'id', 'name', 'email', 'level', 'notes',
  'telegramChatId', 'status', 'birthYear', 'goal', 'materials',
  'monthlyGoalMinutes', 'birthday', 'xp', 'recordPracticeMin', 'badges',
  'silencioUntil', 'parentEmail', 'parentChatId', 'familyKey',
  'photoPath', 'driveFolderId', 'teacherId', 'archived',
  'hourlyRate', 'discountPercent', 'billingStart', 'debtRemindedAt',
  'tags', 'learningStyle', 'analysis', 'permissions',
  'createdAt', 'updatedAt',
] as const

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null)

function studentBackupRow(s: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of STUDENT_BACKUP_FIELDS) {
    const v = s[f]
    if (v instanceof Date) out[f] = iso(v)
    else out[f] = v ?? null
  }
  return out
}

export async function buildBackupPayload(): Promise<Record<string, unknown>> {
  const [students, sessions, tasks, items, submissions, attachments, templates, edits, teachers, settings, scheduled] =
    await Promise.all([
      db.student.findMany(),
      db.session.findMany(),
      db.task.findMany(),
      db.taskItem.findMany(),
      db.submission.findMany(),
      db.taskAttachment.findMany(),
      db.taskTemplate.findMany(),
      db.taskEdit.findMany(),
      db.teacher.findMany(),
      db.setting.findMany(),
      // دور ۲۰ — نقطهٔ کور بکاپ: پیام‌های زمان‌دار هرگز در JSON نبودند؛ ۲۰ ردیف
      // واقعی امروز نابود شد و هیچ نسخهٔ بازیابی وجود نداشت.
      db.scheduledMessage.findMany(),
    ])

  return {
    app: 'daftar-kelass',
    version: 3,
    createdAt: new Date().toISOString(),
    // دور ۲۳: نشانِ ساختار امن — Import نسخهٔ قدیمی (۲) را هم می‌پذیرد اما
    // توکن/رازِ قدیمی را دیگر نمی‌پذیرد.
    secretFree: true,
    counts: {
      students: students.length,
      sessions: sessions.length,
      tasks: tasks.length,
      items: items.length,
      submissions: submissions.length,
      attachments: attachments.length,
      templates: templates.length,
      edits: edits.length,
      scheduled: scheduled.length,
      settings: settings.filter((r) => !isSensitiveSettingKey(r.key)).length,
    },
    // دور ۲۳ (P0-1): allowlist فیلد — token/parentToken و هر فیلد آیندهٔ حساس حذف می‌شوند
    students: students.map((s) => studentBackupRow(s as unknown as Record<string, unknown>)),
    sessions: sessions.map((s) => ({
      ...s,
      date: s.date.toISOString(),
      createdAt: s.createdAt.toISOString(),
    })),
    tasks: tasks.map((t) => ({
      ...t,
      dueDate: t.dueDate?.toISOString() ?? null,
      sentAt: t.sentAt?.toISOString() ?? null,
      remindedAt: t.remindedAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
    })),
    items: items.map((i) => ({
      ...i,
      doneAt: i.doneAt?.toISOString() ?? null,
    })),
    submissions: submissions.map((s) => ({
      ...s,
      submittedAt: s.submittedAt.toISOString(),
      checkedAt: s.checkedAt?.toISOString() ?? null,
    })),
    attachments: attachments.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
    templates: templates.map((t) => ({ ...t, createdAt: t.createdAt.toISOString() })),
    edits: edits.map((e) => ({ ...e, at: e.at.toISOString() })),
    // دور ۲۰ — پیام‌های زمان‌دار (همگانی و شخصی) با همهٔ فیلدها
    scheduled: scheduled.map((m) => ({
      ...m,
      at: m.at.toISOString(),
      sentAt: m.sentAt?.toISOString() ?? null,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
    })),
    // استادها: بدون id رکوردِ حساس‌تری صادر نمی‌شوند؛ رمزها هرگز نبوده‌اند
    teachers: teachers.map((t) => ({ id: t.id, name: t.name, createdAt: t.createdAt.toISOString() })),
    // دور ۲۳ (P0-1): تنظیمات فقط با کلیدهای غیر حساس — رازها در فایل نیستند
    settings: settings
      .filter((r) => !isSensitiveSettingKey(r.key))
      .map((r) => ({ key: r.key, value: r.value })),
  }
}
