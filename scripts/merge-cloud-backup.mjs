#!/usr/bin/env node
/**
 * همگام‌سازی قبل از انتشار (pre-deploy sync)
 *
 * مسئله: هر deploy سایتِ ابری را با seed بستهٔ انتشار از نو راه‌اندازی می‌کند؛
 * یعنی تغییراتی که روی نسخهٔ زندهٔ ابری انجام شده (شاگرد جدید، تسک جدید و…)
 * اگر از قبل جمع نشوند، در انتشار بعدی از بین می‌روند.
 *
 * راه‌حل: این اسکریپت بکاپ زندهٔ سایت ابری را می‌گیرد و رکوردهایش را با
 * دیتابیسِ محلیِ سندباکس ادغام می‌کند (upsert بر اساس id — چیزی حذف نمی‌شود).
 * بعد restage همین DB ادغام‌شده را به‌عنوان seed منتشر می‌کند.
 *
 * اجرا: node scripts/merge-cloud-backup.mjs [https://آدرس-سایت]
 */

import { PrismaClient } from '@prisma/client'

const SITE = process.argv[2] || 'https://daftar-kelas-md6f.zai-ai.site'
const DB = process.env.MERGE_DB || '/home/z/my-project/db/custom.db'

process.env.DATABASE_URL = `file:${DB}`
const db = new PrismaClient()

const toDate = (v) => {
  if (typeof v !== 'string' || !v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

async function main() {
  // ۱) بکاپ زندهٔ سایت ابری
  const res = await fetch(`${SITE}/api/backup`, {
    signal: AbortSignal.timeout(30_000),
    headers: { 'cache-control': 'no-store' },
  })
  if (!res.ok) {
    console.log(`[merge] سایت جواب بکاپ نداد (${res.status}) — از نسخهٔ محلی استفاده می‌شود`)
    return
  }
  const body = await res.json()
  if (!body || !Array.isArray(body.students)) {
    console.log('[merge] خروجی بکاپ معتبر نبود — رد شد')
    return
  }

  let stats = { students: 0, sessions: 0, tasks: 0, items: 0, submissions: 0, attachments: 0, templates: 0, edits: 0, settings: 0 }

  // ۲) ادغام upsert — مثل POST /api/backup (بدون حذف چیزی)
  for (const s of body.students || []) {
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
        status: s.status ? String(s.status) : 'active',
        parentEmail: s.parentEmail ? String(s.parentEmail) : null,
        archived: Boolean(s.archived),
        createdAt: toDate(s.createdAt) ?? new Date(),
      },
    })
    stats.students++
  }

  for (const x of body.sessions || []) {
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
    stats.sessions++
  }

  for (const t of body.tasks || []) {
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
        reminderCount: t.reminderCount == null ? 0 : Number(t.reminderCount) || 0,
        dependsOnTaskId: t.dependsOnTaskId ? String(t.dependsOnTaskId) : null,
        pairId: t.pairId ? String(t.pairId) : null,
        createdAt: toDate(t.createdAt) ?? new Date(),
      },
    })
    stats.tasks++
  }

  for (const i of body.items || []) {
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
        difficulty: i.difficulty == null ? null : Number(i.difficulty),
        confidence: i.confidence == null ? null : Number(i.confidence),
      },
    })
    stats.items++
  }

  for (const x of body.submissions || []) {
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
        quality: x.quality == null ? null : Number(x.quality),
        feedback: x.feedback ? String(x.feedback) : null,
        audioName: x.audioName ? String(x.audioName) : null,
        practiceSeconds: x.practiceSeconds == null ? null : Number(x.practiceSeconds) || null,
        submittedAt: toDate(x.submittedAt) ?? new Date(),
        checkedAt: toDate(x.checkedAt),
      },
    })
    stats.submissions++
  }

  for (const a of body.attachments || []) {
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
    stats.attachments++
  }

  for (const t of body.templates || []) {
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
    stats.templates++
  }

  // تاریخچهٔ تغییرات تکلیف
  for (const e of body.edits || []) {
    if (!e.id || !e.taskId || !e.summary) continue
    await db.taskEdit.upsert({
      where: { id: String(e.id) },
      update: {},
      create: {
        id: String(e.id),
        taskId: String(e.taskId),
        summary: String(e.summary),
        at: toDate(e.at) ?? new Date(),
      },
    })
    stats.edits++
  }

  // تنظیمات (نام استاد، SMTP، آدرس عمومی و…) — تغییرات انجام‌شده روی ابر هم منتقل شود
  for (let st of body.settings || []) {
    if (!st.key || typeof st.value !== 'string') continue
    // تنظیمات تلگرام ادغامِ در سطحِ فیلد می‌خواهد، نه جایگزینیِ کامل:
    // مقدارِ خالیِ ابر (مثل توکن رباتِ ذخیره‌نشده) نباید توکنِ موجودِ محلی را پاک کند.
    // معماری ربات (نسخهٔ ۳): Poll فقط روی «نمونهٔ اصلی» (سندباکس/پیش‌نمایش) است؛
    // وب‌هوک و حقِ Poll فقط از نسخهٔ محلی تعیین می‌شوند و آفستِ بالاتر برنده است.
    if (st.key === 'telegram') {
      try {
        const cloudTg = JSON.parse(st.value)
        const localRow = await db.setting.findUnique({ where: { key: 'telegram' } })
        const localTg = localRow ? JSON.parse(localRow.value) : {}
        const merged = { ...localTg, ...cloudTg }
        for (const field of ['botToken', 'teacherChatId', 'channelChatId']) {
          if (!cloudTg[field] && localTg[field]) merged[field] = localTg[field]
        }
        // وب‌هوک و حقِ Poll: فقط تصمیمِ نسخهٔ اصلی
        merged.webhookUrl = localTg.webhookUrl ?? null
        merged.webhookSecret = localTg.webhookSecret ?? cloudTg.webhookSecret ?? undefined
        merged.pollEnabled = localTg.pollEnabled ?? true
        // آفستِ بالاتر برنده — تا آپدیتِ خوانده‌شده دوباره نخورَد
        if (typeof cloudTg.offset === 'number' && typeof localTg.offset === 'number') {
          merged.offset = Math.max(localTg.offset, cloudTg.offset)
        }
        st = { key: 'telegram', value: JSON.stringify(merged) }
      } catch {
        /* JSON خراب — همان مقدار ابر نوشته می‌شود */
      }
    }
    await db.setting.upsert({
      where: { key: String(st.key) },
      update: { value: String(st.value) },
      create: { key: String(st.key), value: String(st.value) },
    })
    stats.settings++
  }

  console.log(`[merge] دیتای زندهٔ ابر با DB محلی ادغام شد:`, JSON.stringify(stats))
}

main()
  .catch((e) => {
    console.warn('[merge] هشدار — ادغام انجام نشد:', e?.message || e)
    // شکستِ همگام‌سازی نباید انتشار را متوقف کند
    process.exitCode = 0
  })
  .finally(() => db.$disconnect())
