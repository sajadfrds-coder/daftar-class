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

  // ——— دور ۱۰ — احترام به سنگ‌مزارها ———
  // این اسکریپت مستقل از لایهٔ سینک عمل می‌کند؛ بدون این فیلتر، هر ردیفی که
  // محلی حذف و سنگ‌مزار شده باشد (مثل شاگردهای ghost تستی) اگر هنوز در DB
  // ابرِ کهنه مانده باشد، در هر deploy از نو «احیا» می‌شد (شاهد: ۳ شاگرد
  // «داور۵ پروبو» که با اینکه حذف+سنگ‌مزار شده بودند در merge بعدی برگشتند).
  const tombRows = await db.syncTomb.findMany({ select: { table: true, refId: true } })
  const tombs = new Set(tombRows.map((t) => `${t.table}:${t.refId}`))
  let skippedTombed = 0
  const TABLE_OF = { students: 'students', sessions: 'sessions', tasks: 'tasks', items: 'items', submissions: 'submissions', attachments: 'attachments', templates: 'templates', edits: 'edits', teachers: 'teachers' }
  for (const [key, table] of Object.entries(TABLE_OF)) {
    if (Array.isArray(body[key])) {
      const before = body[key].length
      body[key] = body[key].filter((r) => {
        if (tombs.has(`${table}:${String(r?.id ?? '')}`)) { skippedTombed++; return false }
        return true
      })
      if (body[key].length < before) console.log(`[merge] ${before - body[key].length} ردیف ${key} به‌خاطر سنگ‌مزار محلی رد شد`)
    }
  }
  // شاگرد با چت ساختگی تست، هرگز از ابر برنمی‌گردد — حتی اگر سنگ‌مزارش گم شده باشد
  if (Array.isArray(body.students)) {
    const before = body.students.length
    const isTestGhost = (s) => /^9(90|9[07])/.test(String(s?.telegramChatId || '')) || String(s?.name || '').includes('پروبو')
    body.students = body.students.filter((s) => !isTestGhost(s))
    if (body.students.length < before) console.log(`[merge] ${before - body.students.length} شاگردِ ghost تستی از merge رد شد`)
  }
  if (skippedTombed) console.log(`[merge] مجموعاً ${skippedTombed} ردیفِ سنگ‌مزارشده از merge رد شد (حذف محلی محفوظ می‌ماند)`)

  let stats = { students: 0, sessions: 0, tasks: 0, items: 0, submissions: 0, attachments: 0, templates: 0, edits: 0, settings: 0 }

  // ۲) ادغام upsert — مثل POST /api/backup (بدون حذف چیزی)
  for (const s of body.students || []) {
    if (!s.id || !s.name || !s.token) continue
    await db.student.upsert({
      where: { id: String(s.id) },
      // فیلدهای رباتِ شاگرد: اگر شاگرد در غیابِ نمونهٔ اصلی روی ابر وصل شده باشد،
      // آیدی تلگرامش باید به DB محلی برگردد (فقط وقتی ابر مقدار دارد — وگرنه مقدار محلی می‌ماند)
      update: {
        telegramChatId: s.telegramChatId ? String(s.telegramChatId) : undefined,
        parentChatId: s.parentChatId ? String(s.parentChatId) : undefined,
      },
      create: {
        id: String(s.id),
        name: String(s.name),
        email: s.email ? String(s.email) : null,
        level: s.level ? String(s.level) : null,
        notes: s.notes ? String(s.notes) : null,
        token: String(s.token),
        parentToken: s.parentToken ? String(s.parentToken) : null,
        telegramChatId: s.telegramChatId ? String(s.telegramChatId) : null,
        parentChatId: s.parentChatId ? String(s.parentChatId) : null,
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
      // تایید وقت کلاس از سمت شاگرد (از تلگرام): اگر در غیبتِ نمونهٔ اصلی روی ابر ثبت
      // شده باشد، باید به پنل استاد برگردد — فقط وقتی ابر مقدار دارد (وگرنه محلی می‌ماند)
      update: {
        confirmStatus: x.confirmStatus ? String(x.confirmStatus) : undefined,
        confirmSentAt: toDate(x.confirmSentAt) ?? undefined,
        confirmMsgId: x.confirmMsgId == null ? undefined : Number(x.confirmMsgId),
        confirmAnswerAt: toDate(x.confirmAnswerAt) ?? undefined,
        confirmNote: x.confirmNote ? String(x.confirmNote) : undefined,
        remindedAt: toDate(x.remindedAt) ?? undefined,
      },
      create: {
        id: String(x.id),
        studentId: String(x.studentId),
        date,
        durationMin: Number(x.durationMin) || 0,
        topics: String(x.topics ?? ''),
        notes: x.notes ? String(x.notes) : null,
        status: x.status ? String(x.status) : 'held',
        confirmStatus: x.confirmStatus ? String(x.confirmStatus) : null,
        confirmSentAt: toDate(x.confirmSentAt),
        confirmMsgId: x.confirmMsgId == null ? null : Number(x.confirmMsgId),
        confirmAnswerAt: toDate(x.confirmAnswerAt),
        confirmNote: x.confirmNote ? String(x.confirmNote) : null,
        remindedAt: toDate(x.remindedAt),
        createdAt: toDate(x.createdAt) ?? new Date(),
      },
    })
    stats.sessions++
  }

  for (const t of body.tasks || []) {
    if (!t.id || !t.studentId || !t.title) continue
    await db.task.upsert({
      where: { id: String(t.id) },
      // فیلدهای ربات (سینتکِ شاگرد): زمانِ تکلیف و وضعیت تحویل اگر در غیبتِ
      // نمونهٔ اصلی روی ابر ثبت شده باشد، باید به پنل استاد برگردد.
      // وضعیت «checked» فقط از استاد می‌آید — محلی می‌ماند.
      update: {
        status: String(t.status ?? 'pending') === 'submitted' ? 'submitted' : undefined,
        tgSentAt: toDate(t.tgSentAt) ?? undefined,
        timeSpentMin: t.timeSpentMin == null ? undefined : Number(t.timeSpentMin),
        timeReportedAt: toDate(t.timeReportedAt) ?? undefined,
        timeAskedAt: toDate(t.timeAskedAt) ?? undefined,
        remindedAt: toDate(t.remindedAt) ?? undefined,
        reminderCount: t.reminderCount == null ? undefined : Math.max(0, Number(t.reminderCount) || 0),
        parentAlertedAt: toDate(t.parentAlertedAt) ?? undefined,
      },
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
        tgSentAt: toDate(t.tgSentAt),
        timeSpentMin: t.timeSpentMin == null ? null : Number(t.timeSpentMin),
        timeReportedAt: toDate(t.timeReportedAt),
        timeAskedAt: toDate(t.timeAskedAt),
        parentAlertedAt: toDate(t.parentAlertedAt),
        createdAt: toDate(t.createdAt) ?? new Date(),
      },
    })
    stats.tasks++
  }

  // دور ۳ — ردّ ردیف‌های سنگ‌مزارشده (حذف واقعی) در بکاپ ابر
  let tombstoned = new Set()
  try {
    const tombs = await db.syncTomb.findMany({ select: { table: true, refId: true } })
    tombstoned = new Set(tombs.map((t) => `${t.table}:${t.refId}`))
  } catch { /* جدول نبود */ }
  const skipTomb = (table, id) => tombstoned.has(`${table}:${String(id)}`)

  // دور ۳ — گارد والد برای همهٔ جدول‌های فرزند در بکاپ ابر
  const localStudentIds = new Set((await db.student.findMany({ select: { id: true } })).map((s) => s.id))
  const localTaskIds = new Set((await db.task.findMany({ select: { id: true } })).map((t) => t.id))
  const hasStudent = (id) => localStudentIds.has(String(id)) || (body.students || []).some((s) => String(s.id) === String(id))
  const hasTask = (id) => localTaskIds.has(String(id)) || (body.tasks || []).some((t) => String(t.id) === String(id))

  if (body.sessions) body.sessions = body.sessions.filter((x) => x?.id && x?.studentId && hasStudent(x.studentId) && !skipTomb('sessions', x.id))
  if (body.tasks) body.tasks = body.tasks.filter((x) => x?.id && x?.studentId && hasStudent(x.studentId) && !skipTomb('tasks', x.id))
  if (body.submissions) body.submissions = body.submissions.filter((x) => x?.id && x?.taskId && hasTask(x.taskId) && !skipTomb('submissions', x.id))
  if (body.edits) body.edits = body.edits.filter((x) => x?.id && x?.taskId && hasTask(x.taskId) && !skipTomb('edits', x.id))
  if (body.payments) body.payments = body.payments.filter((x) => x?.id && x?.studentId && hasStudent(x.studentId) && !skipTomb('payments', x.id))
  if (body.packages) body.packages = body.packages.filter((x) => x?.id && x?.studentId && hasStudent(x.studentId) && !skipTomb('packages', x.id))
  if (body.grades) body.grades = body.grades.filter((x) => x?.id && x?.studentId && hasStudent(x.studentId) && !skipTomb('grades', x.id))
  if (body.notes) body.notes = body.notes.filter((x) => x?.id && x?.studentId && hasStudent(x.studentId) && !skipTomb('notes', x.id))
  if (body.dailyTexts) body.dailyTexts = body.dailyTexts.filter((x) => x?.id && x?.studentId && hasStudent(x.studentId) && !skipTomb('dailyTexts', x.id))
  if (body.attempts) body.attempts = body.attempts.filter((x) => x?.id && !skipTomb('attempts', x.id))
  if (body.students) body.students = body.students.filter((x) => x?.id && !skipTomb('students', x.id))

  // دور ۲ — گارد orphan: آیتمی که پدرش نه در بکاپ هست نه در DB محلی، رد می‌شود
  // (قبلاً FK violation کل ادغام را می‌شکست یا orphan برمی‌گشت و در سینک می‌چرخید)
  const knownTaskIds = new Set((body.tasks || []).map((t) => String(t.id)))
  {
    const local = await db.task.findMany({ select: { id: true } })
    for (const t of local) knownTaskIds.add(t.id)
  }
  if (body.items) body.items = body.items.filter((x) => x?.id && x?.taskId && hasTask(x.taskId) && !skipTomb('items', x.id))
  for (const i of body.items || []) {
    if (!i.id || !i.taskId || !i.text) continue
    if (!knownTaskIds.has(String(i.taskId))) continue
    await db.taskItem.upsert({
      where: { id: String(i.id) },
      // تیک‌خوردن آیتم‌ها و خودارزیابی شاگرد — سمتِ شاگرد است؛ اگر روی ابر انجام
      // شده باشد (صفحهٔ شاگرد روی سایت عمومی) باید به پنل استاد برگردد.
      update: {
        done: i.done ? true : undefined,
        doneAt: toDate(i.doneAt) ?? undefined,
        confidence: i.confidence == null ? undefined : Number(i.confidence),
      },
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
        // وب‌هوک، حقِ Poll و مقصد رله: فقط تصمیمِ نسخهٔ اصلی
        merged.webhookUrl = localTg.webhookUrl ?? null
        merged.webhookSecret = localTg.webhookSecret ?? cloudTg.webhookSecret ?? undefined
        merged.pollEnabled = localTg.pollEnabled ?? true
        merged.relayUrl = localTg.relayUrl ?? cloudTg.relayUrl ?? undefined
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

  // Round 3 - ghost scrub
  try {
    const markers = ['داور۳', '[دور۲-تست]', 'داور۳-ریپرو']
    const ghosts = await db.student.findMany({ where: { OR: markers.map((m) => ({ name: { contains: m } })) }, select: { id: true, name: true } })
    for (const g of ghosts) {
      await db.$executeRawUnsafe('INSERT OR IGNORE INTO SyncTomb (id, "table", refId, deletedAt) VALUES (?, ?, ?, CURRENT_TIMESTAMP)', 'tomb-s-' + g.id, 'students', g.id)
      await db.student.delete({ where: { id: g.id } }).catch(() => {})
    }
    if (ghosts.length) console.log('erge] ghost scrubbed:', ghosts.length)
  } catch (e) { console.warn('erge] scrub fail:', e && e.message) }

  // دور ۱۱ — خوددرمانیِ post-merge: هر ردیفی که از بکاپ بدون والدش به DB
  // محلی رسیده (۳ تکلیفِ «پروبو دور۵» همین‌طوی برگشته بودند) اول سنگ‌مزار
  // می‌گیرد بعد حذف می‌شود — نه echo ابر و نه merge بعدی احیایش می‌کند.
  // الگو: 'جدولِفرزند ستونِارجاع جدولِوالد کلیدِسنگ‌مزار' (فاصله‌جدا)
  try {
    const RELS = [
      'TaskItem taskId Task items',
      'TaskAttachment taskId Task attachments',
      'TaskEdit taskId Task edits',
      'Submission taskId Task submissions',
      'SessionFeedback sessionId Session sfeedbacks',
      'ExamAttempt examId Exam attempts',
      'HandoutAssignment handoutId Handout handoutAssignments',
      'HandoutAssignment studentId Student handoutAssignments',
      'Task studentId Student tasks',
      'Session studentId Student sessions',
      'Payment studentId Student payments',
      'Package studentId Student packages',
      'StudentNote studentId Student notes',
      'GradeEntry studentId Student grades',
      'DailyText studentId Student dailyTexts',
      'GoogleConnection studentId Student gconnections',
      'GroupMember groupId StudentGroup members',
      'GroupMember studentId Student members',
      'VocabCard studentId Student vocab',
      'ScheduledMessage studentId Student scheduled',
    ].map((s) => s.split(' '))
    let healed = 0
    for (const [t, col, parent, tombKey] of RELS) {
      const w = `"${col}" IS NULL OR "${col}" NOT IN (SELECT "id" FROM "${parent}")`
      const rows = await db.$queryRawUnsafe(`SELECT "id" FROM "${t}" WHERE ${w}`)
      if (!rows || rows.length === 0) continue
      for (const r of rows) {
        await db.$executeRawUnsafe(
          'INSERT OR IGNORE INTO SyncTomb (id, "table", refId, deletedAt) VALUES (?, ?, ?, CURRENT_TIMESTAMP)',
          `r11-${tombKey}-${r.id}`, tombKey, r.id
        )
      }
      const n = await db.$executeRawUnsafe(`DELETE FROM "${t}" WHERE ${w}`)
      healed += n
      console.log(`[merge] دور ۱۱ — پاک‌سازی یتیم ${t}.${col}: ${n} ردیف`)
    }
    if (healed) console.log(`[merge] دور ۱۱ — مجموعاً ${healed} ردیف یتیم سنگ‌مزار و حذف شد`)
  } catch (e) { console.warn('[merge] دور ۱۱ orphan heal failed:', e && e.message) }

  console.log(`[merge] دیتای زندهٔ ابر با DB محلی ادغام شد:`, JSON.stringify(stats))
}

main()
  .catch((e) => {
    console.warn('[merge] هشدار — ادغام انجام نشد:', e?.message || e)
    // شکستِ همگام‌سازی نباید انتشار را متوقف کند
    process.exitCode = 0
  })
  .finally(() => db.$disconnect())
