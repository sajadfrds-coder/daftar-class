import { db } from '@/lib/db'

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
    settings,
  }
}
