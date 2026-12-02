import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { clearSettingsCache } from '@/lib/settings'

/**
 * بکاپ کامل داده‌ها (JSON) و بازیابی آن.
 *
 * GET  → فایل JSON کامل: شاگردها، جلسات، تکالیف، آیتم‌ها، تحویلها، تنظیمات
 * POST → بازیابی: رکوردهای فایل با رکوردهای فعلی ادغام می‌شوند (upsert بر اساس id).
 *        چیزی حذف نمی‌شود — حتی اگر فایل قدیمی باشد دادهٔ فعلی از بین نمی‌رود.
 *
 * نکتهٔ امنیتی: فایل بکاپ شامل تنظیم ایمیل (و رمز آن) هم هست تا بازیابی واقعاً کامل
 * باشد؛ این فایل خصوصی است و نباید برای کسی فرستاده شود.
 */

export async function GET() {
  try {
    const [students, sessions, tasks, items, submissions, attachments, templates, settings] = await Promise.all([
      db.student.findMany(),
      db.session.findMany(),
      db.task.findMany(),
      db.taskItem.findMany(),
      db.submission.findMany(),
      db.taskAttachment.findMany(),
      db.taskTemplate.findMany(),
      db.setting.findMany(),
    ])

    const payload = {
      app: 'daftar-kelass',
      version: 1,
      createdAt: new Date().toISOString(),
      counts: {
        students: students.length,
        sessions: sessions.length,
        tasks: tasks.length,
        items: items.length,
        submissions: submissions.length,
        attachments: attachments.length,
        templates: templates.length,
      },
      students: students.map((s) => ({
        ...s,
        createdAt: s.createdAt.toISOString(),
      })),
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
      submissions: submissions.map((x) => ({
        ...x,
        submittedAt: x.submittedAt.toISOString(),
        checkedAt: x.checkedAt?.toISOString() ?? null,
      })),
      attachments: attachments.map((a) => ({
        ...a,
        createdAt: a.createdAt.toISOString(),
      })),
      templates: templates.map((t) => ({
        ...t,
        createdAt: t.createdAt.toISOString(),
      })),
      settings,
    }

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="daftar-kelass-backup.json"`,
        'cache-control': 'no-store',
      },
    })
  } catch (e) {
    console.error('GET /api/backup error', e)
    return NextResponse.json({ error: 'ساخت فایل بکاپ ناموفق بود' }, { status: 500 })
  }
}

const toDate = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

export async function POST(request: Request) {
  try {
    const body = await request.json()

    if (!body || typeof body !== 'object' || !Array.isArray(body.students)) {
      return NextResponse.json({ error: 'فایل بکاپ معتبر نیست' }, { status: 400 })
    }

    let restored = { students: 0, sessions: 0, tasks: 0, items: 0, submissions: 0, attachments: 0, templates: 0, settings: 0 }

    // شاگردها
    for (const s of body.students as Record<string, unknown>[]) {
      if (!s.id || !s.name || !s.token) continue
      await db.student.upsert({
        where: { id: String(s.id) },
        update: {},
        create: {
          id: String(s.id),
          name: String(s.name),
          email: s.email ? String(s.email) : null,
          level: s.level ? String(s.level) : null,
          notes: s.notes ? String(s.notes) : null,
          token: String(s.token),
          parentToken: s.parentToken ? String(s.parentToken) : null,
          telegramChatId: s.telegramChatId ? String(s.telegramChatId) : null,
          archived: Boolean(s.archived),
          createdAt: toDate(s.createdAt) ?? new Date(),
        },
      })
      restored.students++
    }

    // جلسات
    if (Array.isArray(body.sessions)) {
      for (const x of body.sessions as Record<string, unknown>[]) {
        if (!x.id || !x.studentId) continue
        const date = toDate(x.date)
        if (!date) continue
        await db.session.upsert({
          where: { id: String(x.id) },
          update: {},
          create: {
            id: String(x.id),
            studentId: String(x.studentId),
            date,
            durationMin: Number(x.durationMin) || 0,
            topics: String(x.topics ?? ''),
            notes: x.notes ? String(x.notes) : null,
            status: x.status ? String(x.status) : 'held',
            createdAt: toDate(x.createdAt) ?? new Date(),
          },
        })
        restored.sessions++
      }
    }

    // تکالیف
    if (Array.isArray(body.tasks)) {
      for (const t of body.tasks as Record<string, unknown>[]) {
        if (!t.id || !t.studentId || !t.title) continue
        await db.task.upsert({
          where: { id: String(t.id) },
          update: {},
          create: {
            id: String(t.id),
            studentId: String(t.studentId),
            title: String(t.title),
            dueDate: toDate(t.dueDate),
            status: String(t.status ?? 'pending'),
            sentAt: toDate(t.sentAt),
            sentVia: t.sentVia ? String(t.sentVia) : null,
            recurring: Boolean(t.recurring),
            recurringWeekday: t.recurringWeekday == null ? null : Number(t.recurringWeekday),
            recurringDueDays: t.recurringDueDays == null ? null : Number(t.recurringDueDays),
            parentTaskId: t.parentTaskId ? String(t.parentTaskId) : null,
            remindedAt: toDate(t.remindedAt),
            createdAt: toDate(t.createdAt) ?? new Date(),
          },
        })
        restored.tasks++
      }
    }

    // آیتم‌های چک‌لیست
    if (Array.isArray(body.items)) {
      for (const i of body.items as Record<string, unknown>[]) {
        if (!i.id || !i.taskId || !i.text) continue
        await db.taskItem.upsert({
          where: { id: String(i.id) },
          update: {},
          create: {
            id: String(i.id),
            taskId: String(i.taskId),
            text: String(i.text),
            order: Number(i.order) || 0,
            done: Boolean(i.done),
            doneAt: toDate(i.doneAt),
          },
        })
        restored.items++
      }
    }

    // تحویلها
    if (Array.isArray(body.submissions)) {
      for (const x of body.submissions as Record<string, unknown>[]) {
        if (!x.id || !x.taskId) continue
        await db.submission.upsert({
          where: { id: String(x.id) },
          update: {},
          create: {
            id: String(x.id),
            taskId: String(x.taskId),
            driveLink: x.driveLink ? String(x.driveLink) : null,
            note: x.note ? String(x.note) : null,
            fileName: x.fileName ? String(x.fileName) : null,
            filePath: x.filePath ? String(x.filePath) : null,
            quality: x.quality == null ? null : Number(x.quality),
            feedback: x.feedback ? String(x.feedback) : null,
            audioPath: x.audioPath ? String(x.audioPath) : null,
            audioName: x.audioName ? String(x.audioName) : null,
            submittedAt: toDate(x.submittedAt) ?? new Date(),
            checkedAt: toDate(x.checkedAt),
          },
        })
        restored.submissions++
      }
    }

    // تنظیمات
    if (Array.isArray(body.settings)) {
      for (const st of body.settings as { key?: string; value?: string }[]) {
        if (!st.key || typeof st.value !== 'string') continue
        await db.setting.upsert({
          where: { key: st.key },
          update: { value: st.value },
          create: { key: st.key, value: st.value },
        })
        restored.settings++
      }
      // تنظیمات بازیابی‌شده باید کش قدیمی را بی‌اعتبار کند
      clearSettingsCache()
    }

    // پیوستهای تکلیف
    if (Array.isArray(body.attachments)) {
      for (const a of body.attachments as Record<string, unknown>[]) {
        if (!a.id || !a.taskId || !a.filePath) continue
        await db.taskAttachment.upsert({
          where: { id: String(a.id) },
          update: {},
          create: {
            id: String(a.id),
            taskId: String(a.taskId),
            fileName: String(a.fileName ?? ''),
            filePath: String(a.filePath),
            createdAt: toDate(a.createdAt) ?? new Date(),
          },
        })
        restored.attachments++
      }
    }

    // قالبهای تکلیف
    if (Array.isArray(body.templates)) {
      for (const t of body.templates as Record<string, unknown>[]) {
        if (!t.id || !t.name || !t.items) continue
        await db.taskTemplate.upsert({
          where: { id: String(t.id) },
          update: {},
          create: {
            id: String(t.id),
            name: String(t.name),
            items: typeof t.items === 'string' ? t.items : JSON.stringify(t.items),
            createdAt: toDate(t.createdAt) ?? new Date(),
          },
        })
        restored.templates++
      }
    }

    return NextResponse.json({ ok: true, restored })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'بازیابی بکاپ ناموفق بود'
    console.error('POST /api/backup error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
