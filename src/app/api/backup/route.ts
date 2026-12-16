import { teacherOnly, teacherContext } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { clearSettingsCache } from '@/lib/settings'
import { buildBackupPayload, findSecretKeys } from '@/lib/backup-data'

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

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
    // مرحلهٔ ۳ ممیزی (P0): بکاپ کامل/بازیابی فقط مالک — نه هر استادِ واردشده
    const teacher = await teacherContext(request)
    if (teacher.role !== 'owner') return NextResponse.json({ error: 'بکاپ کامل فقط برای مالک قابل دسترسی است' }, { status: 403 })
  try {
    const payload = await buildBackupPayload()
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
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
    // مرحلهٔ ۳ ممیزی (P0): بکاپ کامل/بازیابی فقط مالک — نه هر استادِ واردشده
    const teacher = await teacherContext(request)
    if (teacher.role !== 'owner') return NextResponse.json({ error: 'بکاپ کامل فقط برای مالک قابل دسترسی است' }, { status: 403 })
  try {
    const body = await request.json()

    if (!body || typeof body !== 'object' || !Array.isArray(body.students)) {
      return NextResponse.json({ error: 'فایل بکاپ معتبر نیست' }, { status: 400 })
    }

    let restored = { students: 0, sessions: 0, sessionsSkipped: 0, tasks: 0, tasksSkipped: 0, items: 0, itemsSkipped: 0, submissions: 0, submissionsSkipped: 0, attachments: 0, attachmentsSkipped: 0, templates: 0, settings: 0 }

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

    // دور ۴ — گارد والد در بازیابی: والدِ موجود در بکاپ یا DB معتبر است؛
    // فرزندِ بی‌والد رد می‌شود (قبل FK می‌شکست و کل بازیابی می‌ایستاد).
    const studentIds = new Set<string>()
    for (const s of body.students as Record<string, unknown>[]) if (s?.id) studentIds.add(String(s.id))
    for (const r of await db.student.findMany({ select: { id: true } })) studentIds.add(r.id)

    // جلسات
    if (Array.isArray(body.sessions)) {
      for (const x of body.sessions as Record<string, unknown>[]) {
        if (!x.id || !x.studentId) continue
        if (!studentIds.has(String(x.studentId))) { restored.sessionsSkipped++; continue }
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
        if (!studentIds.has(String(t.studentId))) { restored.tasksSkipped++; continue }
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
            reminderCount: t.reminderCount == null ? 0 : Number(t.reminderCount) || 0,
            dependsOnTaskId: t.dependsOnTaskId ? String(t.dependsOnTaskId) : null,
            createdAt: toDate(t.createdAt) ?? new Date(),
          },
        })
        restored.tasks++
      }
    }

    // دور ۴ — بعد از بازیابی تکالیف: فقط تکلیفِ واقعاً موجود (در بکاپ یا DB) والدِ معتبر است
    const taskIds = new Set<string>()
    if (Array.isArray(body.tasks)) for (const t of body.tasks as Record<string, unknown>[]) if (t?.id) taskIds.add(String(t.id))
    for (const r of await db.task.findMany({ select: { id: true } })) taskIds.add(r.id)

    // آیتم‌های چک‌لیست
    if (Array.isArray(body.items)) {
      // دور ۲ — گارد orphan: آیتمِ بی‌والد (Task پاک‌شده) بازیابی نشود؛
      // قبلاً FK violation کل بازیابی بکاپ را می‌شکست.
      const parentIds = new Set<string>()
      if (Array.isArray(body.tasks)) for (const t of body.tasks as Record<string, unknown>[]) if (t?.id) parentIds.add(String(t.id))
      const local = await db.task.findMany({ select: { id: true } })
      for (const t of local) parentIds.add(t.id)
      for (const i of body.items as Record<string, unknown>[]) {
        if (!i.id || !i.taskId || !i.text) continue
        if (!parentIds.has(String(i.taskId))) { restored.itemsSkipped = (restored.itemsSkipped || 0) + 1; continue }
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
            difficulty: i.difficulty == null ? null : Number(i.difficulty),
            confidence: i.confidence == null ? null : Number(i.confidence),
          },
        })
        restored.items++
      }
    }

    // تحویلها
    if (Array.isArray(body.submissions)) {
      for (const x of body.submissions as Record<string, unknown>[]) {
        if (!x.id || !x.taskId) continue
        // دور ۴ — گارد والد: تحویلِ تکلیفِ ناموجود بازیابی نمی‌شود
        if (!taskIds.has(String(x.taskId))) { restored.submissionsSkipped++; continue }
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
            practiceSeconds: x.practiceSeconds == null ? null : Number(x.practiceSeconds) || null,
            feedbackAudioPath: x.feedbackAudioPath ? String(x.feedbackAudioPath) : null,
            feedbackAudioName: x.feedbackAudioName ? String(x.feedbackAudioName) : null,
            submittedAt: toDate(x.submittedAt) ?? new Date(),
            checkedAt: toDate(x.checkedAt),
          },
        })
        restored.submissions++
      }
    }

    // تنظیمات
    if (Array.isArray(body.settings)) {
      // مرحلهٔ ۳ ممیزی (P0): فایلِ حاوی کلیدهای حیاتی به‌کلی رد می‌شود —
      // restoreِ dk_session_secret با مقدارِ معلوم یعنی جعلِ کوکیِ مالک.
      // نسخه‌های جدید بکاپ اصلاً این کلیدها را ندارند (در مبدأ حذف می‌شوند).
      const forbidden = findSecretKeys(body.settings as { key?: string }[] | undefined)
      if (forbidden.length > 0) {
        return NextResponse.json(
          { error: `فایل بکاپ شامل کلیدهای امنیتی است (${forbidden.join('، ')}) — بازیابی رد شد؛ این کلیدها را از فایل حذف کنید.` },
          { status: 400 }
        )
      }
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
        // دور ۴ — گارد والد: پیوستِ تکلیفِ ناموجود بازیابی نمی‌شود
        if (!taskIds.has(String(a.taskId))) { restored.attachmentsSkipped++; continue }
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
