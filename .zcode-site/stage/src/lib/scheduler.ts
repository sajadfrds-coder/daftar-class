import { db } from '@/lib/db'
import { getSmtp, getTeacherName, getPublicBaseUrl, getSetting, setSetting } from '@/lib/settings'
import { buildReminderEmail, sendMail, buildEmailContent } from '@/lib/email'
import { persianWeekStart, persianWeekdayIndex, formatJalali } from '@/lib/jalali'
import { getTelegram, sendTelegramMessage, buildReminderTelegramText } from '@/lib/telegram'
import { sendWeeklyParentReports } from '@/lib/messaging'
import { runAutoBackup } from '@/lib/autobackup'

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
/** یک دور کامل نگهداری — ارزان و مقاوم به خطا */
export async function runMaintenance(): Promise<void> {
  if (running) return
  running = true
  try {
    await ensureRecurringTasks()
    await sendDueReminders()
    await sendSessionReminders()
    await runWeeklyParentReports()
    await runAutoBackup().catch(() => {})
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
  console.log('[scheduler] started — recurring tasks & reminders every 30min')
}
