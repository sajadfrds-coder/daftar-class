import { db } from '@/lib/db'

/**
 * مرحلهٔ ۳ ممیزی (P0×۲) — کلیدهای Setting که هرگز نباید از برنامه خارج شوند
 * (نه در فایل بکاپ، نه به درایو، نه به هیچ مسیرِ خروجی).
 * جایگزینیِ dk_session_secret با مقدارِ معلوم = جعلِ کوکیِ مالک؛ نشتِ botToken/
 * refreshToken/رمز SMTP = تصاحب کامل کانال‌های بیرونی.
 */
export const SECRET_SETTING_KEYS = new Set([
  'dk_session_secret', // کلید امضای کوکی نشست
  'dk_setup_code', // کد راه‌اندازی اولیه
  'telegram', // botToken رمزنگاری‌شده + webhookSecret + رمز رله
  'smtp', // رمز ارسال ایمیل
  'drive', // refresh_token گوگل
  'vapidKeys', // کلید خصوصی push
  'aiFallbackKeys', // کلیدهای API هوش مصنوعی
  'instanceId', // هویت نمونه — بازیابی‌اش سینک را می‌شکند
  'seeded', // پرچم یک‌بارمصرف بوت
  'botPinHash',
])

export function isSecretSettingKey(key: string): boolean {
  return SECRET_SETTING_KEYS.has(key)
}

/** کلیدهای حیاتیِ موجود در ورودیِ restore — مسیرِ POST /api/backup فایلِ حاوی آن‌ها را رد می‌کند */
export function findSecretKeys(settingsInput: { key?: string }[] | undefined): string[] {
  if (!Array.isArray(settingsInput)) return []
  return settingsInput
    .map((s) => String(s?.key || ''))
    .filter((k) => SECRET_SETTING_KEYS.has(k))
}

/**
 * ساخت payload بکاپ کامل — مشترک بین مسیر /api/backup و بکاپ خودکار شبانه.
 * همهٔ تاریخ‌ها ISO می‌شوند تا فایل JSON قابل انتقال باشد.
 */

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
    version: 2,
    createdAt: new Date().toISOString(),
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
    },
    students: students.map((s) => ({ ...s, createdAt: s.createdAt.toISOString() })),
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
    teachers: teachers.map((t) => ({ id: t.id, name: t.name, createdAt: t.createdAt.toISOString() })),
    // مرحلهٔ ۳ ممیزی: اسرار هرگز در فایل بکاپ نمی‌روند — همان نقطهٔ واحد که
    // /api/backup و autobackup شبانه هر دو از همین payload استفاده می‌کنند.
    settings: settings.filter((s) => !SECRET_SETTING_KEYS.has(s.key)),
  }
}
