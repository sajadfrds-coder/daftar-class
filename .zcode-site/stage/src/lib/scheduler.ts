import { db } from '@/lib/db'
import { getSmtp, getTeacherName, getPublicBaseUrl, getSetting, setSetting } from '@/lib/settings'
import { buildReminderEmail, sendMail, buildEmailContent } from '@/lib/email'
import { persianWeekStart, persianWeekdayIndex, formatJalali, getJalaliParts } from '@/lib/jalali'
import { getTelegram, sendTelegramMessage, sendTelegramHtml, buildReminderTelegramText, autoSyncThrottled, askTaskTime, sendTaskToTelegram, retryOutbox, sendScheduledMessages, sendChartToChat, sendStoredTelegramFile, escapeTelegramHtml } from '@/lib/telegram'
import { sendWeeklyParentReports } from '@/lib/messaging'
import { runAutoBackup } from '@/lib/autobackup'
import { getBotFeatures, logBotEvent } from '@/lib/bot-stats'

/**
 * زمان‌بند داخلی سرور:
 * ۱) تکلیف‌های هفتگی خودکار را برای هفتهٔ جاری می‌سازد
 * ۲) یادآوری ددلاین: مرحلهٔ اول (۲۴ ساعت مانده) و دوم (۶ ساعت مانده)
 * ۳) یادآوری جلسهٔ فردا به شاگرد
 * ۴) گزارش هفتگی والدین + بکاپ خودکار شبانه
 *
 * هر ۳۰ دقیقه اجرا می‌شود؛ علاوه بر آن با باز شدن پنل استاد هم (در /api/data)
 * با محدودیت دفعات صدا زده می‌شود.
 */

let running = false

// حداقل فاصلهٔ بین اجرای نگهداریِ برخاسته از باز شدن پنل استاد
// (هر Poll ۳۰ ثانیه‌ای /api/data نباید کل دیتابیس را اسکن کند)
let lastMaintenanceAt = 0
const MAINTENANCE_MIN_INTERVAL_MS = 10 * 60_000

/** نسخهٔ سبک runMaintenance برای فراخوانی از /api/data — با محدودیت دفعات */
export async function runMaintenanceThrottled(): Promise<void> {
  if (Date.now() - lastMaintenanceAt < MAINTENANCE_MIN_INTERVAL_MS) return
  lastMaintenanceAt = Date.now()
  await runMaintenance()
}

/** روزِ وقوعِ بعدیِ تکرار هفتگی (۹ صبح همان روز) */
function nextOccurrence(weekday: number, now = new Date()): Date {
  const todayIdx = persianWeekdayIndex(now)
  const weekStart = persianWeekStart(now)
  let dayOffset = weekday
  if (weekday < todayIdx) dayOffset = weekday + 7 // این هفته گذشته — هفتهٔ بعد
  const d = new Date(weekStart)
  d.setDate(d.getDate() + dayOffset)
  d.setHours(9, 0, 0, 0)
  return d
}

/** تکلیف‌های تکرارشوندهٔ هفتگی را برای نزدیک‌ترین وقوع ایجاد می‌کند */
export async function ensureRecurringTasks(): Promise<number> {
  // تنظیمات یک‌بار برای همهٔ تکالیف خوانده شود (نه برای هر تکلیف)
  let teacherName = ''
  let origin = ''
  let smtp = null as Awaited<ReturnType<typeof getSmtp>>
  const tg = await getTelegram()
  const send = tg?.botToken

  const masters = await db.task.findMany({
    where: { recurring: true },
    include: { items: { orderBy: { order: 'asc' } }, student: true, attachments: true },
  })
  let created = 0

  for (const master of masters) {
    const weekday = master.recurringWeekday ?? persianWeekdayIndex(master.createdAt)
    const dueDays = master.recurringDueDays ?? 3
    const occurrence = nextOccurrence(weekday)

    // آیا برای همین وقوع قبلاً نسخهٔ هفتگی ساخته شده؟
    // (تطبیق روی «روزِ» مهلت — هر روز یک پنجرهٔ ۲۴ ساعته)
    const dueDay = new Date(occurrence)
    dueDay.setDate(dueDay.getDate() + dueDays)
    dueDay.setHours(0, 0, 0, 0)
    const dueFrom = dueDay
    const dueTo = new Date(dueDay)
    dueTo.setDate(dueTo.getDate() + 1)

    const existing = await db.task.findFirst({
      where: {
        parentTaskId: master.id,
        OR: [
          { dueDate: { gte: dueFrom, lt: dueTo } },
          { dueDate: null, createdAt: { gte: occurrence, lt: dueTo } },
        ],
      },
    })
    if (existing) continue

    // مهلت تحویل: پایانِ روزِ (وقوع + چند روز)
    const due = new Date(occurrence)
    due.setDate(due.getDate() + dueDays)
    due.setHours(23, 59, 0, 0)

    const child = await db.task.create({
      data: {
        studentId: master.studentId,
        title: `${master.title} — هفتهٔ ${formatJalali(occurrence)}`,
        dueDate: due,
        parentTaskId: master.id,
        items: { create: master.items.map((i) => ({ text: i.text, order: i.order })) },
      },
    })
    created += 1

    // ارسال خودکار به شاگرد (ایمیل و تلگرام) — خطا نباید ساخته‌شدن را خراب کند
    try {
      if (!teacherName) {
        teacherName = await getTeacherName()
        origin = (await getPublicBaseUrl()) || ''
        smtp = await getSmtp()
      }
      const emailTask = {
        studentName: master.student.name,
        taskTitle: child.title,
        dueDate: due.toISOString(),
        items: master.items.map((i) => ({ id: i.id, text: i.text })),
      }

      const smtpOk = Boolean(smtp && smtp.user && smtp.pass && master.student.email && origin)
      if (smtpOk) {
        const content = buildEmailContent(emailTask, teacherName, origin, master.student.token)
        await sendMail(smtp!, master.student.email!, content)
        await db.task.update({
          where: { id: child.id },
          data: { sentAt: new Date(), sentVia: 'auto' },
        })
      }

      if (send && master.student.telegramChatId) {
        await sendTelegramMessage(
          master.student.telegramChatId,
          `📚 تکلیف جدید\n«${child.title}»\nمهلت: ${formatJalali(due)}\n${origin}/?s=${master.student.token}`
        )
      }
    } catch (e) {
      console.error('auto-send recurring task failed', e)
    }
  }

  return created
}

/**
 * یادآوری خودکار برای تکلیف‌های تحویل‌نشده — دو مرحله:
 *  مرحلهٔ ۱: ۲۴ ساعت آخر (اگر هیچ یادآوری نرفته)
 *  مرحلهٔ ۲: ۶ ساعت آخر (اگر فقط مرحلهٔ ۱ رفته)
 */
export async function sendDueReminders(): Promise<number> {
  const soon = new Date(Date.now() + 24 * 3_600_000)
  const tasks = await db.task.findMany({
    where: {
      status: 'pending',
      dueDate: { gte: new Date(), lte: soon },
      parentTaskId: null,
      reminderCount: { lt: 2 },
    },
    include: { items: { orderBy: { order: 'asc' } }, student: true },
  })

  // تنظیمات یک‌بار برای همهٔ یادآوری‌ها
  const [smtp, teacherName, origin] = await Promise.all([getSmtp(), getTeacherName(), getPublicBaseUrl()])
  const smtpOk = Boolean(smtp && smtp.user && smtp.pass && origin)

  let sent = 0
  for (const task of tasks) {
    if (!task.dueDate) continue

    // مرحلهٔ ۲ فقط وقتی ۶ ساعت مانده و مرحلهٔ ۱ قبلاً رفته
    const hoursLeft = (task.dueDate.getTime() - Date.now()) / 3_600_000
    const stage = task.reminderCount === 0 ? 1 : task.reminderCount === 1 && hoursLeft <= 6 ? 2 : 0
    if (stage === 0) continue

    let delivered = false

    // ایمیل
    try {
      if (smtpOk && task.student.email) {
        const content = buildReminderEmail(
          {
            studentName: task.student.name,
            taskTitle: task.title,
            dueDate: task.dueDate.toISOString(),
            items: task.items.map((i) => ({ id: i.id, text: i.text })),
          },
          teacherName,
          origin!,
          task.student.token
        )
        await sendMail(smtp!, task.student.email, content)
        delivered = true
      }
    } catch (e) {
      console.error('reminder email failed', e)
    }

    // تلگرام
    try {
      if (task.student.telegramChatId) {
        const ok = await sendTelegramMessage(
          task.student.telegramChatId,
          buildReminderTelegramText(task.student.name, task.title, task.dueDate)
        )
        if (ok) delivered = true
      }
    } catch (e) {
      console.error('reminder telegram failed', e)
    }

    if (delivered) {
      await db.task.update({
        where: { id: task.id },
        data: { remindedAt: new Date(), reminderCount: stage },
      })
      try {
        await db.taskEdit.create({
          data: { taskId: task.id, summary: `یادآوری خودکار مرحلهٔ ${stage} ارسال شد` },
        })
      } catch { /* لاگ اختیاری است */ }
      sent += 1
    }
  }
  return sent
}

/** یادآوری جلسهٔ نزدیک (۲۴ ساعت قبل) به شاگرد — «فردا کلاس داری» */
export async function sendSessionReminders(): Promise<number> {
  const from = new Date()
  const to = new Date(Date.now() + 24 * 3_600_000)
  const sessions = await db.session.findMany({
    where: {
      date: { gte: from, lte: to },
      status: { in: ['held', 'makeup'] },
      remindedAt: null,
    },
    include: { student: true },
  })
  if (sessions.length === 0) return 0

  const [smtp, teacherName] = await Promise.all([getSmtp(), getTeacherName()])
  let sent = 0

  for (const session of sessions) {
    const when = `${formatJalali(session.date)} — ساعت ${String(session.date.getHours()).padStart(2, '0')}:${String(session.date.getMinutes()).padStart(2, '0')}`
    let delivered = false

    // تلگرام
    try {
      if (session.student.telegramChatId) {
        const ok = await sendTelegramMessage(
          session.student.telegramChatId,
          `📅 یادآوری کلاس\nسلام ${session.student.name}، فردا کلاس اسپانیایی داری.\nزمان: ${when}\nمدت: ${session.durationMin} دقیقه`
        )
        if (ok) delivered = true
      }
    } catch (e) {
      console.error('session reminder telegram failed', e)
    }

    // ایمیل
    try {
      if (smtp?.user && smtp.pass && session.student.email) {
        await sendMail(smtp, session.student.email, {
          subject: 'یادآوری کلاس فردا',
          text: `سلام ${session.student.name}،\nفردا کلاس اسپانیایی داری.\nزمان: ${when}\nمدت: ${session.durationMin} دقیقه\n\n— ${teacherName}`,
          html: `<div dir="rtl" style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px">
            <h2 style="font-size:15px;color:#7c3aed">📅 یادآوری کلاس</h2>
            <p style="line-height:2;font-size:14px">سلام ${session.student.name}، فردا کلاس اسپانیایی داری.<br>زمان: ${when}<br>مدت: ${session.durationMin} دقیقه</p>
            <p style="color:#94a3b8;font-size:12px">— ${teacherName}</p>
          </div>`,
        })
        delivered = true
      }
    } catch (e) {
      console.error('session reminder email failed', e)
    }

    if (delivered) {
      await db.session.update({ where: { id: session.id }, data: { remindedAt: new Date() } })
      sent += 1
    }
  }
  return sent
}

/** گزارش هفتگی والدین — هر ۷ روز یک‌بار */
export async function runWeeklyParentReports(): Promise<number> {
  const last = await getSetting<string>('lastWeeklyParentReportAt')
  if (last) {
    const lastAt = new Date(last)
    if (!isNaN(lastAt.getTime()) && Date.now() - lastAt.getTime() < 6.5 * 24 * 3600 * 1000) return 0
  }
  const origin = (await getPublicBaseUrl()) || ''
  if (!origin) return 0
  const sent = await sendWeeklyParentReports(origin)
  await setSetting('lastWeeklyParentReportAt', new Date().toISOString())
  return sent
}

/**
 * اعلان خودکار والدین — وقتی شاگرد ۲ تکلیف سرسری‌گذشتهٔ تحویل‌نشده دارد.
 * پیام به ایمیل/تلگرام والد می‌رود و تکالیف شمرده‌شده علامت می‌خورند تا
 * دوباره برای همان تکالیف پیام نرود.
 */
export async function sendParentOverdueAlerts(): Promise<number> {
  const now = new Date()
  // تکالیف تحویل‌نشده که مهلتشان بیش از ۲۴ ساعت گذشته و هنوز والد خبردار نشده
  const overdue = await db.task.findMany({
    where: {
      status: 'pending',
      dueDate: { lt: new Date(now.getTime() - 24 * 3600_000) },
      parentAlertedAt: null,
    },
    include: { student: true },
    orderBy: { dueDate: 'asc' },
  })
  if (overdue.length === 0) return 0

  const byStudent = new Map<string, typeof overdue>()
  for (const t of overdue) {
    const list = byStudent.get(t.studentId)
    if (list) list.push(t)
    else byStudent.set(t.studentId, [t])
  }

  const [smtp, teacherName] = await Promise.all([getSmtp(), getTeacherName()])
  let sent = 0

  for (const [studentId, tasks] of byStudent) {
    // آستانه: حداقل ۲ تکلیف انجام‌نشده
    if (tasks.length < 2) continue
    const student = tasks[0].student
    const hasEmail = Boolean(smtp?.user && smtp.pass && student.parentEmail)
    const hasTelegram = Boolean(student.parentChatId)
    if (!hasEmail && !hasTelegram) continue

    const list = tasks.slice(0, 5).map((t) => `• «${t.title}» — مهلت: ${formatJalali(t.dueDate!)}`).join('\n')
    const text = `سلام,\n${student.name} تا الان ${tasks.length} تکلیف انجام‌نداده است:\n${list}\nلطفاً همراهی کنید تا تحویل انجام شود.\n\n— ${teacherName}`
    let delivered = false

    try {
      if (hasEmail) {
        await sendMail(smtp!, student.parentEmail!, {
          subject: 'تکالیف انجام‌نشده',
          text,
          html: `<div dir="rtl" style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px">
            <h2 style="font-size:15px;color:#b3542e">تکالیف انجام‌نشده</h2>
            <p style="line-height:2;font-size:14px">${text.replace(/\n/g, '<br>')}</p>
          </div>`,
        })
        delivered = true
      }
    } catch (e) {
      console.error('parent overdue alert email failed', e)
    }

    try {
      if (student.parentChatId) {
        const ok = await sendTelegramMessage(student.parentChatId, text)
        if (ok) delivered = true
      }
    } catch (e) {
      console.error('parent overdue alert telegram failed', e)
    }

    if (delivered) {
      // تکالیف خبردارشده علامت می‌خورند — دوباره پیام نمی‌روند
      await Promise.all(
        tasks.map((t) => db.task.update({ where: { id: t.id }, data: { parentAlertedAt: new Date() } }))
      )
      sent += 1
    }
    void studentId
  }
  return sent
}

/**
 * پرسش خودکارِ «چقدر زمان گذاشتی؟» — برای تکلیفی که مهلتش گذشته و شاگرد هنوز
 * زمانِ همان تکلیف را اعلام نکرده. هر تکلیف فقط یک بار پرسیده می‌شود
 * (timeAskedAt)؛ فقط برای شاگردهای وصل‌شده به تلگرام.
 */
export async function askOverdueTaskTimes(): Promise<number> {
  const t = await getTelegram()
  if (!t?.botToken) return 0
  const cutoff = new Date(Date.now() - 6 * 3600_000)
  const tasks = await db.task.findMany({
    where: {
      dueDate: { lt: cutoff },
      status: { in: ['pending', 'submitted'] },
      timeSpentMin: null,
      timeAskedAt: null,
      student: { telegramChatId: { not: null } },
    },
    take: 10,
  })
  let asked = 0
  for (const task of tasks) {
    const r = await askTaskTime(task.id)
    if (r.ok) asked += 1
  }
  return asked
}

/** گزارش ماهانهٔ چاپی والدین — اول هر ماه شمسی، لینک گزارش به ایمیل والد می‌رود */
export async function runMonthlyParentReports(): Promise<number> {
  const last = await getSetting<string>('lastMonthlyParentReportAt')
  const now = new Date()
  if (last) {
    const lastAt = new Date(last)
    // اول ماه شمسی؟ با شروع ماه جاری مقایسه می‌کنیم
    const { persianMonthStart } = await import('@/lib/jalali')
    const monthStart = persianMonthStart(now)
    if (!isNaN(lastAt.getTime()) && lastAt >= monthStart) return 0
  }
  const origin = (await getPublicBaseUrl()) || ''
  const smtp = await getSmtp()
  const teacherName = await getTeacherName()
  if (!origin || !smtp?.user || !smtp.pass) return 0

  const parents = await db.student.findMany({
    where: { archived: false, parentEmail: { not: null } },
    select: { name: true, parentEmail: true, parentToken: true, familyKey: true },
  })
  // هر والد فقط یک ایمیل (با کلید خانواده ادغام می‌شود)
  const seen = new Set<string>()
  let sent = 0
  for (const p of parents) {
    const key = p.familyKey || `p:${p.parentToken}`
    if (seen.has(key)) continue
    seen.add(key)
    const link = p.familyKey
      ? `${origin}/api/parent-report?f=${encodeURIComponent(p.familyKey)}`
      : `${origin}/api/parent-report?p=${encodeURIComponent(p.parentToken || '')}`
    try {
      await sendMail(smtp, p.parentEmail!, {
        subject: 'گزارش ماهانهٔ کلاس',
        text: `سلام,\nگزارش ماهانهٔ کلاس ${p.name} آماده شد — از این لینک ببینید و در صورت نیاز چاپش کنید:\n${link}\n\n— ${teacherName}`,
        html: `<div dir="rtl" style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px">
          <h2 style="font-size:15px;color:#b3542e">📊 گزارش ماهانهٔ کلاس</h2>
          <p style="line-height:2;font-size:14px">سلام,<br>گزارش ماهانهٔ کلاس ${p.name} آماده است:</p>
          <p style="margin:16px 0"><a href="${link}" style="background:#b3542e;color:#fff;padding:10px 22px;border-radius:10px;text-decoration:none;display:inline-block">دیدن گزارش ماهانه</a></p>
          <p style="color:#94a3b8;font-size:12px">— ${teacherName}</p>
        </div>`,
      })
      sent += 1
    } catch (e) {
      console.error('monthly parent report failed', e)
    }
  }
  await setSetting('lastMonthlyParentReportAt', now.toISOString())
  return sent
}
/** یک دور کامل نگهداری — ارزان و مقاوم به خطا */
export async function runMaintenance(): Promise<void> {
  if (running) return
  running = true
  try {
    // ——— رهبری: فقط یک نمونه یادآوری‌ها را بفرستد ———
    // نمونهٔ اصلی (سندباکس/پنل استاد) همیشه رهبر است؛ نسخهٔ ابریِ
    // همیشه‌آنلاین فقط وقتی رهبر می‌شود که نمونهٔ اصلی از دسترس خارج
    // شده باشد (رله خراب) — وگرنه یادآوری‌ها دوبل ارسال می‌شدند.
    let leader = true
    try {
      const { schedulerLeaderActive } = await import('./telegram-ha')
      leader = await schedulerLeaderActive()
    } catch {
      /* ماژول HA در دسترس نیست — ادامه بده (این نمونه خودش رهبر است) */
    }
    if (!leader) return

    // سینک تلگرام: /start های جدید خودکار وصل می‌شوند (هر ۱۰ دقیقه حداکثر یک بار)
    await autoSyncThrottled()
    await ensureRecurringTasks()
    await sendDueReminders()
    await sendSessionReminders()
    await askOverdueTaskTimes().catch(() => {})
    await runWeeklyParentReports()
    await sendParentOverdueAlerts().catch(() => {})
    await runMonthlyParentReports().catch(() => {})
    await runAutoBackup().catch(() => {})
    // ——— ربات نسخهٔ ۴: تولد، نگهبان زنجیره، نمودار هفتگی، پلی‌لیست ———
    await sendBirthdayGreetings().catch(() => {})
    await sendStreakGuardWarnings().catch(() => {})
    await sendWeeklyCharts().catch(() => {})
    await sendWeeklyPlaylist().catch(() => {})
  } catch (e) {
    console.error('maintenance run failed', e)
  } finally {
    running = false
  }
}

let timer: ReturnType<typeof setInterval> | null = null

/** شروع زمان‌بند دائمی سرور (هر ۳۰ دقیقه + یکبار در ابتدا) */
export function startScheduler(): void {
  if (timer) return
  timer = setInterval(() => {
    runMaintenance().catch(() => {})
  }, 30 * 60_000)
  setTimeout(() => {
    runMaintenance().catch(() => {})
  }, 15_000)
  startFastJobs()
  console.log('[scheduler] started — recurring tasks & reminders every 30min')
}

// ————————————————————————————————————————————————
//  شاغل‌های سریع ربات نسخهٔ ۴ — هر ۵ دقیقه:
//  صف اعلان‌های ناموفق (۹۲) + پیام‌های زمان‌دار (۵۶)
// ————————————————————————————————————————————————

let fastJobsTimer: ReturnType<typeof setInterval> | null = null

export function startFastJobs(): void {
  if (fastJobsTimer) return
  fastJobsTimer = setInterval(() => {
    void retryOutbox().catch(() => {})
    void sendScheduledMessages().catch(() => {})
  }, 5 * 60_000)
  setTimeout(() => {
    void retryOutbox().catch(() => {})
    void sendScheduledMessages().catch(() => {})
  }, 60_000)
  console.log('[scheduler] fast jobs started — outbox retry & scheduled messages every 5min')
}

// ————————————————————————————————————————————————
//  شاغل‌های روزانه/هفتگی ربات نسخهٔ ۴
// ————————————————————————————————————————————————

function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function fa2(n: number): string {
  return String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)])
}

/** آیا شاگرد حالت سکوت دارد؟ (۵۷) — اعلان‌های غیرضروری نمی‌آید */
function isSilenced(student: { silencioUntil: Date | null }): boolean {
  return Boolean(student.silencioUntil && student.silencioUntil.getTime() > Date.now())
}

/** پیام تولد شمسی شاگردان (۶۰) — یک بار در روز */
export async function sendBirthdayGreetings(): Promise<number> {
  const features = await getBotFeatures()
  if (!features.birthday) return 0
  const today = dayKey()
  if ((await getSetting<string>('lastBirthdayDay')) === today) return 0
  await setSetting('lastBirthdayDay', today)

  const p = getJalaliParts(new Date())
  const students = await db.student.findMany({
    where: { archived: false, birthday: { not: null }, telegramChatId: { not: null } },
  })
  let sent = 0
  for (const s of students) {
    const parts = String(s.birthday).replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).split(/[/\-]/)
    const m = parseInt(parts[0], 10)
    const d = parseInt(parts[1], 10)
    if (m !== p.jm || d !== p.jd) continue
    const teacherName = await getTeacherName()
    const r = await sendTelegramHtml(
      s.telegramChatId!,
      `🎂 <b>¡Feliz cumpleaños!</b>\n${escapeTelegramHtml(s.name)} عزیز، تولدت مبارک! 🎉\nامیدوارم سال پر از اسپانیاییِ خوبی داشته باشی 🌻\n\n— ${escapeTelegramHtml(teacherName)}`
    )
    if (r.ok) {
      sent += 1
      void logBotEvent({ kind: 'info', title: `پیام تولد: ${s.name}`, studentId: s.id })
    }
  }
  return sent
}

/** نگهبان زنجیره (۴۴) — شب‌ها به شاگردی که زنجیره‌اش در خطر است هشدار می‌دهد */
export async function sendStreakGuardWarnings(): Promise<number> {
  const features = await getBotFeatures()
  if (!features.streakGuard) return 0
  const now = new Date()
  const hour = now.getHours()
  if (hour < 20) return 0
  const today = dayKey(now)
  if ((await getSetting<string>('lastStreakGuardDay')) === today) return 0
  await setSetting('lastStreakGuardDay', today)

  const students = await db.student.findMany({
    where: { archived: false, status: 'active', telegramChatId: { not: null } },
    include: { tasks: { include: { submission: true } } },
  })
  const { computeStreak } = await import('@/lib/gamify')
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  let sent = 0
  for (const s of students) {
    if (isSilenced(s)) continue
    const streak = computeStreak(
      s.tasks.map((t) => ({
        status: t.status,
        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
        submission: t.submission ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality } : null,
      }))
    )
    if (streak < 2) continue
    const activeToday = s.tasks.some(
      (t) =>
        (t.submission && t.submission.submittedAt >= todayStart) ||
        (t.timeReportedAt && t.timeReportedAt >= todayStart)
    )
    if (activeToday) continue
    const r = await sendTelegramHtml(
      s.telegramChatId!,
      `🔥 <b>زنجیره‌ات در خطر است!</b>\n${fa2(streak)} روز پیوسته تمرین/تحویل داشتی — امشب یک تکلیف کوچک تحویل بده تا زنجیره نشکند 🙏\n<code>/tareas</code> برای دیدن بازترین‌ها.`
    )
    if (r.ok) sent += 1
  }
  return sent
}

/** نمودار هفتگی تمرین + پیشنهاد منبع برای ضعف‌ها (۳۵/۸۰) — جمعه‌ها */
export async function sendWeeklyCharts(): Promise<number> {
  const features = await getBotFeatures()
  if (!features.weeklyChart && !features.resourceSuggest) return 0
  const last = await getSetting<string>('lastWeeklyChartAt')
  if (last) {
    const lastAt = new Date(last)
    if (!isNaN(lastAt.getTime()) && Date.now() - lastAt.getTime() < 6.5 * 24 * 3600 * 1000) return 0
  }
  const now = new Date()
  const wd = persianWeekdayIndex(now)
  const hour = now.getHours()
  // پنجرهٔ ارسال: جمعه عصر تا شنبه ظهر (اگر جمعه سرور خاموش بود، شنبه صبح جبران می‌شود)
  const inWindow = (wd === 5 && hour >= 17) || (wd === 6 && hour < 12)
  if (!inWindow) return 0
  await setSetting('lastWeeklyChartAt', now.toISOString())

  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null } },
    select: { id: true, name: true, telegramChatId: true, silencioUntil: true },
  })
  let sent = 0
  for (const s of students) {
    if (isSilenced(s)) continue
    if (features.weeklyChart) {
      const ok = await sendChartToChat(s.telegramChatId!, s.id, s.name, 28)
      if (ok) sent += 1
    }
    if (features.resourceSuggest) {
      await suggestResourcesForStudent(s.id, s.telegramChatId!, s.name).catch(() => {})
    }
  }
  return sent
}

/** پیشنهاد منبع بر اساس ضعف (۸۰): آیتم‌های «سخت» یا نمره‌های پایین */
async function suggestResourcesForStudent(studentId: string, chatId: string, name: string): Promise<void> {
  const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 3600_000)
  const weakItems = await db.taskItem.findMany({
    where: { confidence: 3, task: { studentId, createdAt: { gte: twoWeeksAgo } } },
    select: { text: true },
    take: 5,
  })
  const checked = await db.submission.findMany({
    where: { task: { studentId }, quality: { not: null }, checkedAt: { gte: twoWeeksAgo } },
    select: { quality: true },
    take: 5,
    orderBy: { checkedAt: 'desc' },
  })
  const avgQ = checked.length ? checked.reduce((a, s) => a + (s.quality || 0), 0) / checked.length : null
  if (weakItems.length === 0 && (avgQ === null || avgQ >= 3)) return

  const keywords = weakItems
    .flatMap((i) => i.text.split(/[\s،,]+/))
    .map((w) => w.trim())
    .filter((w) => w.length >= 3)
    .slice(0, 8)
  const all = await db.resource.findMany({ orderBy: { createdAt: 'desc' }, take: 40 })
  const matched = keywords.length
    ? all.filter((r) => keywords.some((k) => `${r.title} ${r.description || ''} ${r.tags || ''}`.toLowerCase().includes(k.toLowerCase())))
    : []
  const picks = (matched.length > 0 ? matched : all).slice(0, 2)
  if (picks.length === 0) return

  const reason = weakItems.length > 0 ? 'جاهایی که «سخت» علامت زدی' : 'نمره‌های اخیرت'
  const rows: { text: string; callback_data: string }[][] = []
  for (let i = 0; i < picks.length; i += 2) {
    rows.push(picks.slice(i, i + 2).map((r) => ({ text: r.title.slice(0, 26), callback_data: `res:${r.id}` })))
  }
  await sendTelegramHtml(
    chatId,
    `💡 <b>پیشنهاد استاد برای ${escapeTelegramHtml(name)}</b>\nبا توجه به ${reason}، این منابع را ببین:`,
    { keyboard: rows as never }
  )
}

/** پلی‌لیست شنیداری هفتگی (۷۹) — جمعه‌ها */
export async function sendWeeklyPlaylist(): Promise<number> {
  const features = await getBotFeatures()
  if (!features.playlist) return 0
  const last = await getSetting<string>('lastWeeklyPlaylistAt')
  if (last) {
    const lastAt = new Date(last)
    if (!isNaN(lastAt.getTime()) && Date.now() - lastAt.getTime() < 6.5 * 24 * 3600 * 1000) return 0
  }
  const now = new Date()
  const wd = persianWeekdayIndex(now)
  const hour = now.getHours()
  const inWindow = (wd === 5 && hour >= 10) || (wd === 6 && hour < 12)
  if (!inWindow) return 0

  const resources = await db.resource.findMany({ orderBy: { createdAt: 'desc' }, take: 60 })
  const audio = resources.filter(
    (r) => /\.(mp3|ogg|webm|m4a)$/i.test(r.filePath) || /شنیداری|گوش|audio/i.test(`${r.tags || ''} ${r.description || ''}`)
  )
  if (audio.length === 0) {
    await setSetting('lastWeeklyPlaylistAt', now.toISOString())
    return 0
  }
  await setSetting('lastWeeklyPlaylistAt', now.toISOString())

  const picks = audio.slice(0, 5)
  const lines = picks.map((r, i) => `${fa2(i + 1)}. ${escapeTelegramHtml(r.title)}`)
  const rows: { text: string; callback_data: string }[][] = []
  for (let i = 0; i < picks.length; i += 2) {
    rows.push(picks.slice(i, i + 2).map((r) => ({ text: r.title.slice(0, 26), callback_data: `res:${r.id}` })))
  }
  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null } },
    select: { telegramChatId: true, silencioUntil: true },
  })
  let sent = 0
  for (const s of students) {
    if (isSilenced(s)) continue
    const r = await sendTelegramHtml(
      s.telegramChatId!,
      `🎧 <b>پلی‌لیست شنیداری این هفته</b>\n\n${lines.join('\n')}\n\nروی هر کدام بزن تا فایلش بیاید — گوش دادن روزانه چند دقیقه معجزه می‌کند 🌻`,
      { keyboard: rows as never }
    )
    if (r.ok) sent += 1
  }
  return sent
}
