import { teacherContext, canManageOrg, canWrite, audit } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { db } from '@/lib/db'
import { clearSettingsCache } from '@/lib/settings'
import { buildBackupPayload, isSensitiveSettingKey } from '@/lib/backup-data'
import type { Prisma } from '@prisma/client'

/**
 * بکاپ کامل داده‌ها (JSON) و بازیابی آن.
 *
 * GET  → فایل JSON: شاگردها، جلسات، تکالیف، آیتم‌ها، تحویلها، تنظیماتِ غیر حساس
 * POST → بازیابی: رکوردهای فایل با رکوردهای فعلی ادغام می‌شوند (upsert بر اساس id).
 *        چیزی حذف نمی‌شود — حتی اگر فایل قدیمی باشد دادهٔ فعلی از بین نمی‌رود.
 *
 * دور ۲۳ (ممیزی سوم — P0-1/P0-2):
 *  • هر دو عمل فقط برای «مالک» (owner) — قبلاً هر استاد واردشده (حتی فقط‌خواندن)
 *    می‌توانست کل بکاپ را با توکن‌ها و رازها بگیرد یا فایل دلخواه Import کند.
 *  • خروجی بکاپ بدون راز است (allowlist) — رازها بعد از Restore از پنل دوباره
 *    وارد می‌شوند (تلگرام/ایمیل/درایو).
 *  • Import: سقف حجم، اعتبارسنجی ساختار، ممنوعیت کلیدهای حساس در تنظیمات،
 *    تراکنش اتمیک (یا همه یا هیچ) و بازسازی توکن تازه برای شاگردها.
 *  • هر دو عمل در AuditLog ثبت می‌شوند.
 */

/** سقف حجم فایل Import (پیش‌فرض ۲۰MB — با env قابل تغییر) */
const MAX_IMPORT_BYTES = Number(process.env.DK_BACKUP_MAX_BYTES) || 20 * 1024 * 1024
/** سقف تعداد رکورد هر مدل در فایل Import — فایل دستکاری‌شدهٔ غول‌آسا رد شود */
const MAX_ROWS_PER_MODEL = 50_000

export async function GET(request: Request) {
  // دور ۲۳: فقط مالک — استاد معمولی/فقط‌خواندن به بکاپ دسترسی ندارد
  let ctx: Awaited<ReturnType<typeof teacherContext>>
  try {
    ctx = await teacherContext(request)
  } catch {
    return NextResponse.json({ error: 'برای این کار باید وارد شوی', loginRequired: true }, { status: 401 })
  }
  if (!canManageOrg(ctx.role) || !canWrite(ctx.role)) {
    return NextResponse.json({ error: 'دریافت بکاپ فقط برای مالک آموزشگاه ممکن است' }, { status: 403 })
  }
  try {
    const payload = await buildBackupPayload()
    await audit({
      actor: { id: ctx.id, name: ctx.name },
      action: 'backup-export',
      entity: 'backup',
      detail: `خروجی بکاپ گرفته شد — ${(payload as { counts?: Record<string, number> }).counts?.students ?? '?'} شاگرد (بدون راز)`,
    })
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
  // دور ۲۳: فقط مالک — Import فایل بکاپ رکورد و تنظیم دلخواه می‌نویسد
  let ctx: Awaited<ReturnType<typeof teacherContext>>
  try {
    ctx = await teacherContext(request)
  } catch {
    return NextResponse.json({ error: 'برای این کار باید وارد شوی', loginRequired: true }, { status: 401 })
  }
  if (!canManageOrg(ctx.role) || !canWrite(ctx.role)) {
    return NextResponse.json({ error: 'بازیابی بکاپ فقط برای مالک آموزشگاه ممکن است' }, { status: 403 })
  }
  try {
    // سقف حجم: قبل از parse — بدنهٔ غول‌آسا سرور را قفل نکند
    const declared = Number(request.headers.get('content-length') || 0)
    if (declared > MAX_IMPORT_BYTES) {
      return NextResponse.json({ error: 'فایل بکاپ بزرگ‌تر از حد مجاز است' }, { status: 413 })
    }
    const raw = await request.text()
    if (raw.length > MAX_IMPORT_BYTES) {
      return NextResponse.json({ error: 'فایل بکاپ بزرگ‌تر از حد مجاز است' }, { status: 413 })
    }
    const body = raw ? JSON.parse(raw) : null

    // اعتبارسنجی ساختار — دور ۲۳: فقط آرایهٔ students کافی نبود
    if (
      !body || typeof body !== 'object' ||
      body.app !== 'daftar-kelass' ||
      !Array.isArray(body.students)
    ) {
      return NextResponse.json({ error: 'فایل بکاپ معتبر نیست (فایل تولیدشدهٔ خود دفتر کلاس باش)' }, { status: 400 })
    }
    const arrays = ['students', 'sessions', 'tasks', 'items', 'submissions', 'attachments', 'templates', 'settings'] as const
    for (const key of arrays) {
      const v = (body as Record<string, unknown>)[key]
      if (v !== undefined && !Array.isArray(v)) {
        return NextResponse.json({ error: `ساختار فایل بکاپ خراب است (${key})` }, { status: 400 })
      }
      if (Array.isArray(v) && v.length > MAX_ROWS_PER_MODEL) {
        return NextResponse.json({ error: `تعداد رکورد ${key} بیشتر از حد مجاز است` }, { status: 400 })
      }
    }

    const restored = { students: 0, sessions: 0, sessionsSkipped: 0, tasks: 0, tasksSkipped: 0, items: 0, itemsSkipped: 0, submissions: 0, submissionsSkipped: 0, attachments: 0, attachmentsSkipped: 0, templates: 0, settings: 0, settingsSkipped: 0 }

    // ——— دور ۲۳: تراکنش اتمیک — یا همه اعمال می‌شود یا هیچ (بدون حالت نیم‌کاره) ———
    await db.$transaction(
      async (tx: Prisma.TransactionClient) => {
        // شاگردها — توکن تازه: بکاپ جدید توکن ندارد (بدون راز)؛ بکاپ‌های قدیمی که
        // توکن دارند هم باز توکن تازه می‌گیرند (توکن قبلی در دستِ هر کسی که فایل را
        // دیده ممکن است — چرخش اجباری)
        for (const s of body.students as Record<string, unknown>[]) {
          if (!s.id || !s.name || typeof s.name !== 'string' || s.name.length > 200) continue
          await tx.student.upsert({
            where: { id: String(s.id) },
            update: {},
            create: {
              id: String(s.id),
              name: String(s.name),
              email: s.email ? String(s.email) : null,
              level: s.level ? String(s.level) : null,
              notes: s.notes ? String(s.notes) : null,
              token: randomBytes(32).toString('hex'),
              parentToken: randomBytes(32).toString('hex'),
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
        for (const r of await tx.student.findMany({ select: { id: true } })) studentIds.add(r.id)

        // جلسات
        if (Array.isArray(body.sessions)) {
          for (const x of body.sessions as Record<string, unknown>[]) {
            if (!x.id || !x.studentId) continue
            if (!studentIds.has(String(x.studentId))) { restored.sessionsSkipped++; continue }
            const date = toDate(x.date)
            if (!date) continue
            await tx.session.upsert({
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
            await tx.task.upsert({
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
        for (const r of await tx.task.findMany({ select: { id: true } })) taskIds.add(r.id)

        // آیتم‌های چک‌لیست
        if (Array.isArray(body.items)) {
          // دور ۲ — گارد orphan: آیتمِ بی‌والد (Task پاک‌شده) بازیابی نشود؛
          // قبلاً FK violation کل بازیابی بکاپ را می‌شکست.
          const parentIds = new Set<string>()
          if (Array.isArray(body.tasks)) for (const t of body.tasks as Record<string, unknown>[]) if (t?.id) parentIds.add(String(t.id))
          const local = await tx.task.findMany({ select: { id: true } })
          for (const t of local) parentIds.add(t.id)
          for (const i of body.items as Record<string, unknown>[]) {
            if (!i.id || !i.taskId || !i.text) continue
            if (!parentIds.has(String(i.taskId))) { restored.itemsSkipped = (restored.itemsSkipped || 0) + 1; continue }
            await tx.taskItem.upsert({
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
            await tx.submission.upsert({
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

        // تنظیمات — دور ۲۳ (P0-2): کلیدهای حساس هرگز از فایل وارد نمی‌شوند
        if (Array.isArray(body.settings)) {
          for (const st of body.settings as { key?: string; value?: string }[]) {
            if (!st.key || typeof st.key !== 'string' || st.key.length > 100) continue
            if (typeof st.value !== 'string' || st.value.length > 200_000) continue
            if (isSensitiveSettingKey(st.key)) { restored.settingsSkipped++; continue }
            await tx.setting.upsert({
              where: { key: st.key },
              update: { value: st.value },
              create: { key: st.key, value: st.value },
            })
            restored.settings++
          }
        }

        // پیوستهای تکلیف
        if (Array.isArray(body.attachments)) {
          for (const a of body.attachments as Record<string, unknown>[]) {
            if (!a.id || !a.taskId || !a.filePath) continue
            // دور ۴ — گارد والد: پیوستِ تکلیفِ ناموجود بازیابی نمی‌شود
            if (!taskIds.has(String(a.taskId))) { restored.attachmentsSkipped++; continue }
            await tx.taskAttachment.upsert({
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
            await tx.taskTemplate.upsert({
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
      },
      // بکاپ بزرگ = تراکنش طولانی — مهلت پیش‌فرض ۵ ثانیه‌ای Prisma کافی نیست
      { timeout: 120_000, maxWait: 10_000 }
    )

    // تنظیمات بازیابی‌شده باید کش قدیمی را بی‌اعتبار کند
    clearSettingsCache()
    await audit({
      actor: { id: ctx.id, name: ctx.name },
      action: 'backup-import',
      entity: 'backup',
      detail: `بازیابی بکاپ — ${restored.students} شاگرد، ${restored.settings} تنظیم (سازگار)، ${restored.settingsSkipped} کلید حساس رد شد`,
    })
    return NextResponse.json({ ok: true, restored })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'بازیابی بکاپ ناموفق بود'
    console.error('POST /api/backup error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
