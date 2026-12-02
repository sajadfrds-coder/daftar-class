import { db } from '@/lib/db'
import { getSmtp, getTeacherName, getPublicBaseUrl } from '@/lib/settings'
import { buildReminderEmail, sendMail, buildEmailContent } from '@/lib/email'
import { persianWeekStart, persianWeekdayIndex, formatJalali } from '@/lib/jalali'
import { getTelegram, sendTelegramMessage, buildReminderTelegramText } from '@/lib/telegram'

/**
 * زمان‌بند داخلی سرور:
 * ۱) تکلیف‌های هفتگی خودکار را برای هفتهٔ جاری می‌سازد
 * ۲) برای تکلیف‌های نزدیک به مهلت که هنوز تحویل نشده‌اند یادآوری می‌فرستد
 *
 * هر ۳۰ دقیقه اجرا می‌شود؛ علاوه بر آن با هر بار باز شدن پنل استاد هم
 * (در مسیر /api/data) یک‌بار صدا زده می‌شود تا اگر سرور تازه بالا آمده
 * چیزی از قلم نیفتد.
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

/** یادآوری خودکار برای تکلیف‌های تحویل‌نشدهٔ نزدیک به مهلت (۲۴ ساعت آخر) */
export async function sendDueReminders(): Promise<number> {
  const soon = new Date(Date.now() + 24 * 3_600_000)
  const tasks = await db.task.findMany({
    where: {
      status: 'pending',
      remindedAt: null,
      dueDate: { gte: new Date(), lte: soon },
      parentTaskId: null,
    },
    include: { items: { orderBy: { order: 'asc' } }, student: true },
  })

  // تنظیمات یک‌بار برای همهٔ یادآوری‌ها
  const [smtp, teacherName, origin] = await Promise.all([getSmtp(), getTeacherName(), getPublicBaseUrl()])
  const smtpOk = Boolean(smtp && smtp.user && smtp.pass && origin)

  let sent = 0
  for (const task of tasks) {
    if (!task.dueDate) continue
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
      await db.task.update({ where: { id: task.id }, data: { remindedAt: new Date() } })
      sent += 1
    }
  }
  return sent
}
/** یک دور کامل نگهداری — ارزان و مقاوم به خطا */
export async function runMaintenance(): Promise<void> {
  if (running) return
  running = true
  try {
    await ensureRecurringTasks()
    await sendDueReminders()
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
