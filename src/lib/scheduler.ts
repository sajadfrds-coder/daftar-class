import { db } from '@/lib/db'
import { healOrphans } from '@/lib/integrity'
import { maybeRunTeacherDigest } from '@/lib/teacher-digest'
import { getSmtp, getTeacherName, getPublicBaseUrl, getSetting, setSetting, claimSettingFlag } from '@/lib/settings'
import { buildReminderEmail, sendMail, buildEmailContent, esc } from '@/lib/email'
import { familyPublicId } from '@/lib/family'
import { persianWeekStart, persianWeekdayIndex, formatJalali, getJalaliParts, faDigits } from '@/lib/jalali'
import { tehranInstant, tehranMidnight, tehranDayKey, tehranParts, getTehranHour } from '@/lib/tz'
import { getTelegram, sendTelegramMessage, sendTelegramHtml, buildReminderTelegramText, autoSyncThrottled, askTaskTime, sendTaskToTelegram, retryOutbox, sendScheduledMessages, sendChartToChat, sendStoredTelegramFile, escapeTelegramHtml, mainKeyboard, purgePendingBriefs } from '@/lib/telegram'
import { sendWeeklyParentReports } from '@/lib/messaging'
import { runAutoBackup } from '@/lib/autobackup'
import { getBotFeatures, logBotEvent } from '@/lib/bot-stats'
import { studentNotifOn, studentNotifOnById, type StudentNotifKey } from '@/lib/notif-prefs'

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
  // دور ۷۵ (جاروبِ setHours) — روی سرورِ UTC، setDate+setHours نه‌تنها «۹
  // محلی» (۱۲:۳۰ تهران) می‌ساخت، بلکه تقویمِ UTC روز را یکی عقب می‌زد و
  // وقوعِ «شنبه» عملاً جمعهٔ ساعت ۹ UTC می‌شد. حالا ۹:۰۰ دیوارِ تهرانِ همان
  // روزِ هفته — مستقل از TZِ پروسه.
  const wp = tehranParts(weekStart)
  return tehranInstant(wp.y, wp.m, wp.d + dayOffset, 9, 0, 0)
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
    // دور ۷۵ — پنجرهٔ روز از نیمه‌شبِ دیوارِ تهران (نه TZِ سرور)
    const op = tehranParts(occurrence)
    const dueFrom = tehranInstant(op.y, op.m, op.d + dueDays)
    const dueTo = tehranInstant(op.y, op.m, op.d + dueDays + 1)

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

    // دور ۳۱-باقیمانده (مرحلهٔ ۲۲ ممیزی) — مسابقهٔ دو نمونهٔ زمان‌بند (ابر +
    // سندباکس هر دو رهبرِ local): هر دو findFirst را خالی می‌دیدند و هر دو
    // نسخهٔ هفتهٔ یکسان را می‌ساختند (تکلیف دوبل برای شاگرد). claim با
    // claimSettingFlag (CAS روی Setting)؛ بازنده بی‌درنگ رد می‌شود.
    // کلید = شناسهٔ master + تاریخ جلالی وقوع — یک‌بارمصرف برای آن هفته.
    // دور ۶۲ — مقدارِ ادعا هم باید برای همان وقوع پایدار باشد؛ قبلاً مُهرِ
    // at: Date.now() بود: CAS فقط مقدارِ یکسان را رد می‌کند، پس مُهرِ
    // میلی‌ثانیه‌ای یعنی رقیبِ هم‌زمان هم همیشه برنده می‌شد و «تک‌بارمصرف»
    // فقط روی کاغذ بود (تکلیفِ هفتهٔ دوبل زیرِ مسابقه). مقدار = همان تاریخِ وقوع.
    const claimed = await claimSettingFlag(`recurring:${master.id}:${formatJalali(occurrence)}`, formatJalali(occurrence)).catch(
      () => true /* خطای claim یعنی دیتابیس زیر فشار است — مسیر قبلی (فقط findFirst) اجرا شود */
    )
    if (!claimed) continue

    // مهلت تحویل: پایانِ روزِ (وقوع + چند روز) — دور ۷۵: ۲۳:۵۹ دیوارِ تهران
    const due = tehranInstant(op.y, op.m, op.d + dueDays, 23, 59, 0)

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
        // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: یادآوری تکلیف خاموش است؟ این یادآوری را رد کن
        if (studentNotifOn(task.student, 'taskReminders')) {
          const ok = await sendTelegramMessage(
            task.student.telegramChatId,
            buildReminderTelegramText(task.student.name, task.title, task.dueDate)
          )
          if (ok) delivered = true
        }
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
    // دور ۷۱ — نمایشِ ساعتِ جلسه از دیوارِ تهران (رفتار-حافظ در TZ=تهران)
    const sp = tehranParts(session.date)
    const when = `${formatJalali(session.date)} — ساعت ${String(sp.h).padStart(2, '0')}:${String(sp.min).padStart(2, '0')}`
    let delivered = false

    // تلگرام
    try {
      if (session.student.telegramChatId) {
        // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: یادآوری کلاس خاموش است؟ نفرست (بعداً دوباره می‌رسد)
        if (!studentNotifOn(session.student, 'classReminders')) continue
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
            <p style="line-height:2;font-size:14px">سلام ${esc(session.student.name)}، فردا کلاس اسپانیایی داری.<br>زمان: ${esc(when)}<br>مدت: ${session.durationMin} دقیقه</p>
            <p style="color:#94a3b8;font-size:12px">— ${esc(teacherName)}</p>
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
  // دور ۳۱ (مرحلهٔ ۲۲ ممیزی) — مُهرِ هفتگی «پس از» ارسال: قبلاً قبل از ارسال
  // زده می‌شد؛ کرش وسط ارسال یعنی والدین گزارشِ آن هفته را نمی‌گرفتند و تا
  // هفتهٔ بعد هم مُهر مانع تلاش مجدد می‌شد. حالا: شکست = بدون مُهر = تلاش دوباره.
  if (sent > 0 || last === null) {
    await setSetting('lastWeeklyParentReportAt', new Date().toISOString())
  }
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

  // دور ۷۷ (جاروبِ کُدِ مرده) — کلیدِ studentId استفاده نمی‌شد؛ جای خالی در تخریبی
  for (const [, tasks] of byStudent) {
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
            <p style="line-height:2;font-size:14px">${esc(text).replace(/\n/g, '<br>')}</p>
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
      // دور ۱۴ — لینک با شناسهٔ مُهرخورده می‌رود؛ کلید خام دیگر پذیرفته نمی‌شود
      ? `${origin}/api/parent-report?f=${encodeURIComponent(await familyPublicId(p.familyKey))}`
      : `${origin}/api/parent-report?p=${encodeURIComponent(p.parentToken || '')}`
    try {
      await sendMail(smtp, p.parentEmail!, {
        subject: 'گزارش ماهانهٔ کلاس',
        text: `سلام,\nگزارش ماهانهٔ کلاس ${p.name} آماده شد — از این لینک ببینید و در صورت نیاز چاپش کنید:\n${link}\n\n— ${teacherName}`,
        html: `<div dir="rtl" style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px">
          <h2 style="font-size:15px;color:#b3542e">📊 گزارش ماهانهٔ کلاس</h2>
          <p style="line-height:2;font-size:14px">سلام,<br>گزارش ماهانهٔ کلاس ${esc(p.name)} آماده است:</p>
          <p style="margin:16px 0"><a href="${link}" style="background:#b3542e;color:#fff;padding:10px 22px;border-radius:10px;text-decoration:none;display:inline-block">دیدن گزارش ماهانه</a></p>
          <p style="color:#94a3b8;font-size:12px">— ${esc(teacherName)}</p>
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
/**
 * دور ۳۳ (مرحلهٔ ۲۷ ممیزی) — نگهداری جدول‌های رشد-بی‌کران.
 *
 * ممیزی: BotEvent خودش ۲۰۰۰ ردیف نگه می‌دارد (bot-stats)، ولی این چهار جدول
 * هیچ pruneای نداشتند و روی نصب‌های شلوغ فقط بزرگ می‌شدند (AIJob با هر
 * فراخوانی AI یک ردیف؛ AuditLog با هر عمل حساس؛ BotOutbox با هر پیام صفی؛
 * SubmissionHistory append-only):
 *  • AuditLog ۱۸۰ روز — پنل ممیزی فقط ۶۰ ردیف آخر را نشان می‌دهد؛
 *    نیم‌سال برای تحلیل فراوانی کافی است.
 *  • AIJob ۱۸۰ روز — آمار داشبورد ۷ روز است؛ سقف مصرف هم «امروز».
 *  • BotOutbox ۳۰ روز — ردیف‌های sent/dead قدیمی فقط برای دیباگ‌اند؛
 *    بازپخش (retryOutbox) فقط ردیف‌های زنده را می‌خواند.
 *  • SubmissionHistory ۱۸۰ روز — پنجرهٔ سینک ۶۰ روز + حاشیه.
 */
export async function pruneGrowthTables(): Promise<void> {
  const DAY = 24 * 3600_000
  const now = Date.now()
  const jobs: { name: string; p: Promise<number> }[] = [
    { name: 'auditLog', p: db.auditLog.deleteMany({ where: { at: { lt: new Date(now - 180 * DAY) } } }).then((r) => r.count) },
    { name: 'aiJob', p: db.aIJob.deleteMany({ where: { at: { lt: new Date(now - 180 * DAY) } } }).then((r) => r.count) },
    { name: 'botOutbox', p: db.botOutbox.deleteMany({ where: { sentAt: { lt: new Date(now - 30 * DAY) } } }).then((r) => r.count) },
    { name: 'submissionHistory', p: db.submissionHistory.deleteMany({ where: { createdAt: { lt: new Date(now - 180 * DAY) } } }).then((r) => r.count) },
  ]
  const results = await Promise.allSettled(jobs.map((j) => j.p))
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value > 0) console.log(`[maintenance] prune ${jobs[i].name}: ${r.value} ردیف قدیمی حذف شد`)
    if (r.status === 'rejected') console.warn(`[maintenance] prune ${jobs[i].name} ناموفق:`, (r.reason as Error)?.message ?? r.reason)
  })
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
    // دور ۱۱ — هر فاز در catch خودش است: یک رابطهٔ خراب نباید کل زنجیرهٔ
    // یادآوری/تمدید را خاموش کند (حادثهٔ «Inconsistent query result»)
    await autoSyncThrottled().catch((e) => console.warn('[maintenance] autoSync:', e instanceof Error ? e.message : e))
    // دور ۱۱ — هر چرخه اول یتیم‌های ارجاعی پاک می‌شوند تا هیچ include
    // دیگری روی ردیف بی‌صاحب (مثل ۳ تکلیف ghost دور۵) نشکند
    await healOrphans().catch(() => {})
    // دور ۳۳ (مرحلهٔ ۲۷) — prune روزانهٔ جدول‌های رشد-بی‌کران؛ سبک است
    // (چهار deleteMany ایندکس‌دار) اما لازم نیست هر ۳۰ دقیقه بچرخد.
    {
      const lastPrune = await getSetting<string>('lastGrowthPruneAt').catch(() => null)
      const fresh = lastPrune && !isNaN(new Date(lastPrune).getTime()) && Date.now() - new Date(lastPrune).getTime() < 20 * 3600_000
      if (!fresh) {
        await pruneGrowthTables().catch(() => {})
        await setSetting('lastGrowthPruneAt', new Date().toISOString()).catch(() => {})
      }
    }
    await ensureRecurringTasks().catch((e) => console.error('[maintenance] recurring:', e instanceof Error ? e.message : e))
    await sendDueReminders().catch((e) => console.error('[maintenance] reminders:', e instanceof Error ? e.message : e))
    await sendSessionReminders().catch((e) => console.error('[maintenance] sessionReminders:', e instanceof Error ? e.message : e))
    await askOverdueTaskTimes().catch(() => {})
    await runWeeklyParentReports().catch((e) => console.error('[maintenance] weeklyReports:', e instanceof Error ? e.message : e))
    await sendParentOverdueAlerts().catch(() => {})
    await runMonthlyParentReports().catch(() => {})
    await runAutoBackup().catch(() => {})
    // ——— ربات نسخهٔ ۴: تولد، نگهبان زنجیره، نمودار هفتگی، پلی‌لیست ———
    await sendBirthdayGreetings().catch(() => {})
    await sendStreakGuardWarnings().catch(() => {})
    await sendWeeklyCharts().catch(() => {})
    await sendWeeklyPlaylist().catch(() => {})
    // ——— نسخهٔ ۵ (فازهای ۱-۴): مالی، پکیج، چک‌لیست، گزارش AI والدین ———
    await runV5Maintenance().catch((e) => {
      console.warn('[v5 maintenance]', e)
    })
    // ——— نسخهٔ ۲۴: نگهبان اتصال‌های گوگل درایوِ شاگردها (روزانه) ———
    await runDriveHealthWatch().catch(() => {})

  } catch (e) {
    console.error('maintenance run failed', e)
  } finally {
    running = false
  }
}

/**
 * نگهبان گوگل درایو — روزی یک‌بار توکن تازه‌سازیِ هر شاگردِ وصل‌شده چک می‌شود.
 * توکن مرده → status='expired' + پیام «دوباره وصل شو» به خود شاگرد (هر ۷۲ ساعت حداکثر)
 * و اگر روزانه بیش از یکی منقضی شده باشد، استاد هم خبر می‌شود.
 */
async function runDriveHealthWatch(): Promise<void> {
  const { getSetting, setSetting } = await import('./settings')
  const last = await getSetting<string>('lastDriveHealthAt')
  if (last) {
    const lastAt = new Date(last)
    if (!isNaN(lastAt.getTime()) && Date.now() - lastAt.getTime() < 20 * 3600_000) return
  }
  await setSetting('lastDriveHealthAt', new Date().toISOString())

  const { checkStudentDrivesHealth } = await import('./student-drive')
  const summary = await checkStudentDrivesHealth()
  if (!summary.checked || !summary.expired) return

  // خبر به استاد — فقط وقتی در این دور کسی منقضی شده باشد
  try {
    const t = await getTelegram()
    if (t?.teacherChatId) {
      await sendTelegramHtml(
        t.teacherChatId,
        [
          '📁 <b>سلامت اتصال‌های گوگل درایو</b>',
          '',
          `بررسی شد: ${faDigits(summary.checked)} شاگرد`,
          `✅ سالم: ${faDigits(summary.healthy)}`,
          `⏳ منقضی: ${faDigits(summary.expired)} — به خودشان پیام «اتصال دوباره» فرستاده شد.`,
          '',
          '<i>علت رایج: برنامهٔ گوگل در حالت Testing است که هر ۷ روز توکن را می‌کُشد. از «راهنمای گوگل» آن را Production کن.</i>',
        ].join('\n'),
        { keyboard: [[{ text: '📁 درایو شاگردها', callbackData: 'mn:tdrive' }]] }
      )
    }
  } catch { /* اختیاری */ }
}

/**
 * نگهداشت نسخهٔ ۵ — هر ۳۰ دقیقه صدا زده می‌شود اما هر بخش فرکانس خودش را دارد:
 *  - یادآوری بدهی: هفته‌ای یک‌بار (داخل خود تابع ضد-اسپم است)
 *  - هشدار اتمام پکیج: فقط وضعیتِ تازه هشدار می‌دهد (alertedAt)
 *  - دور ۸۳ — یادآور پرداخت پیش از سررسید: سه مرحلهٔ یک‌بارمصرف
 *    (۳ روز مانده / امروز / سررسیدگذشته) — گیتِ روزِ تهران داخلِ خودش
 *  - چک‌لیست قبل/بعد کلاس: ۲۴ ساعت قبل و ۱۲ ساعت بعد
 *  - گزارش هفتگی AI والدین: پنجشنبه‌ها
 */
async function runV5Maintenance(): Promise<void> {
  const { sendDebtReminders, sendPackageAlerts, sendPaymentDueReminders } = await import('./telegram-v5')
  await sendDebtReminders().catch(() => {})
  await sendPackageAlerts().catch(() => {})
  await sendPaymentDueReminders().catch(() => {})
  await ensureClassChecklists().catch(() => {})
  await weeklyAiParentReports().catch(() => {})
  // ——— نسخهٔ ۶: هضم هفتگی استاد + کوئیز روزانهٔ واژگان ———
  await weeklyAiTeacherDigest().catch(() => {})
  await dailyAiVocabQuiz().catch(() => {})
  // ——— نسخهٔ ۷: یادآور متن روزانه (دیاریو) ———
  await diarioNudge().catch(() => {})
  // ——— نسخهٔ ۲۵: بروفینگ صبحگاهی + نظرسنجی خودکار پس از کلاس ———
  await dailyMorningBrief().catch(() => {})
  await autoSessionSurveys().catch(() => {})
  // ——— دور ۸۳: گزارشِ شبانهٔ استاد (پیش‌فرض ۲۱:۰۰ تهران؛ ضد-تکرار با CAS) ———
  await maybeRunTeacherDigest().catch(() => {})
}

/** چک‌لیست‌های قبل/بعد کلاس (فاز ۴ — قابلیت ۶۲ و ۶۳) */
const PRE_CHECK_TEMPLATE = ['جزوه/فایل جلسه آماده است؟', 'لینک یا مکان کلاس چک شد؟', 'تمرین جلسهٔ قبل مرور شد؟']
const POST_CHECK_TEMPLATE = ['موضوعات جلسه ثبت شد؟', 'تکلیف این جلسه تعریف شد؟', 'یادداشت مهم برای جلسهٔ بعد؟']

async function ensureClassChecklists(): Promise<void> {
  const now = Date.now()
  const from = new Date(now)
  const to = new Date(now + 24 * 3600_000)
  // جلسات ۲۴ ساعت آینده → چک‌لیست قبل از کلاس
  const upcoming = await db.session.findMany({
    where: { date: { gte: from, lt: to }, status: { in: ['held', 'makeup'] } },
    include: { student: { select: { id: true, name: true, teacherId: true } } },
  })
  // دور ۶۲ — N+1 بسته شد: به‌جای یک findFirst برای هر جلسه، وجودِ چک‌لیست
  // با یک کوئریِ دسته‌ای خوانده می‌شود (رفتار ۱:۱ — همان skip، ۲N→۲ کوئری)
  const donePre = new Set<string | null>(
    upcoming.length
      ? (await db.teacherTodo.findMany({
          where: { kind: 'pre_check', sessionId: { in: upcoming.map((s) => s.id) } },
          select: { sessionId: true },
        })).map((t) => t.sessionId)
      : []
  )
  for (const s of upcoming) {
    if (donePre.has(s.id)) continue
    for (const item of PRE_CHECK_TEMPLATE) {
      await db.teacherTodo.create({
        data: {
          teacherId: s.student.teacherId,
          kind: 'pre_check',
          title: `${item} (${s.student.name} — ${formatJalali(s.date)})`,
          sessionId: s.id,
          studentId: s.studentId,
          dueAt: s.date,
        },
      })
    }
  }
  // جلسات ۱۲ تا ۴۸ ساعت گذشته → چک‌لیست بعد از کلاس
  const pastFrom = new Date(now - 48 * 3600_000)
  const pastTo = new Date(now - 12 * 3600_000)
  const past = await db.session.findMany({
    where: { date: { gte: pastFrom, lt: pastTo }, status: { in: ['held', 'makeup'] } },
    include: { student: { select: { id: true, name: true, teacherId: true } } },
  })
  const donePost = new Set<string | null>(
    past.length
      ? (await db.teacherTodo.findMany({
          where: { kind: 'post_check', sessionId: { in: past.map((s) => s.id) } },
          select: { sessionId: true },
        })).map((t) => t.sessionId)
      : []
  )
  for (const s of past) {
    if (donePost.has(s.id)) continue
    for (const item of POST_CHECK_TEMPLATE) {
      await db.teacherTodo.create({
        data: {
          teacherId: s.student.teacherId,
          kind: 'post_check',
          title: `${item} (${s.student.name} — ${formatJalali(s.date)})`,
          sessionId: s.id,
          studentId: s.studentId,
        },
      })
    }
  }
}

/** گزارش هفتگی هوشمند والدین (فاز ۳ — قابلیت ۱۰۸ و ۱۵۸) — پنجشنبه‌ها */
async function weeklyAiParentReports(): Promise<void> {
  // دور ۷۱ — روزِ هفته از دیوارِ تهران (هم‌اندیسِ getDay قدیمی: ۰=یکشنبه … ۴=پنجشنبه)؛
  // خواهرِ همین تابع در پایین (هضمِ شنبه) از قبل Intlِ تهران می‌خواند — باگِ ۳:۳۰ِ سرورِ UTC بسته شد
  const day = tehranParts(new Date()).weekday // ۴ = پنجشنبه
  if (day !== 4) return
  const key = 'aiParentReportWeek'
  const weekStamp = Math.floor(Date.now() / (7 * 24 * 3600_000))
  // دور ۱۳ — ادعای اتمیک (CAS): دو پاسِ موازی نگهداری دیگر نمی‌توانند هر دو
  // گزارش هفتگی والدین را تولید کنند (AI-جاب دوبل + اسپم والدین)
  if (!(await claimSettingFlag(key, weekStamp))) return

  const { getAutonomy, runAIJob } = await import('@/lib/ai')

  const students = await db.student.findMany({
    where: { archived: false, parentChatId: { not: null } },
    select: { id: true, name: true, level: true, parentChatId: true, teacherId: true },
    take: 20,
  })
  for (const s of students) {
    const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000)
    const [sessions, tasks] = await Promise.all([
      db.session.findMany({
        where: { studentId: s.id, date: { gte: weekAgo }, status: { in: ['held', 'makeup'] } },
        select: { topics: true, durationMin: true },
      }),
      db.task.findMany({
        where: { studentId: s.id, createdAt: { gte: weekAgo } },
        select: { title: true, status: true, submission: { select: { quality: true } } },
      }),
    ])
    if (sessions.length === 0 && tasks.length === 0) continue
    const context = `شاگرد: ${s.name} (سطح ${s.level || '—'})
جلسات این هفته: ${sessions.map((x) => `«${x.topics}» ${x.durationMin} دقیقه`).join('؛ ') || '—'}
تکالیف این هفته: ${tasks.map((t) => `«${t.title}» (${t.status}${t.submission?.quality ? `، کیفیت ${t.submission.quality}/5` : ''})`).join('؛ ') || '—'}`

    try {
      const job = await runAIJob({
        kind: 'parent_report',
        studentId: s.id,
        teacherId: s.teacherId,
        action: 'parent_report',
        prompt: context,
        system: 'گزارش هفتگی کوتاه برای والدین شاگرد کلاس اسپانیایی — فارسی، محترمانه و انگیزشی، حداکثر ۸ خط، با یک پیشنهاد تمرین خانه.',
      })
      if ((await getAutonomy()) === 'auto') {
        // حالت خودکار: مستقیم برای والد ارسال + علامت‌گذاری
        await sendTelegramHtml(
          s.parentChatId!,
          // مرحلهٔ ۱۴ ممیزی: نام شاگرد و خروجی AI متن‌اند نه HTML — escape لازم است
          `👨‍👩‍👧 <b>گزارش هفتگی ${escapeTelegramHtml(s.name)}:</b>\n\n${escapeTelegramHtml(job.output.slice(0, 3000))}`,
          {}
        ).catch(() => {})
        await db.aIJob.update({ where: { id: job.id }, data: { applied: 'applied' } })
      }
      // حالت پیشنهاد: در صف بازبینی تب دستیار AI می‌ماند
    } catch (e) {
      console.warn('[ai parent report]', s.name, e)
    }
  }
}

let timer: ReturnType<typeof setInterval> | null = null

// گارد دوباره-اجرا روی globalThis — هات-ریلودِ dev نسخهٔ تازهٔ ماژول می‌سازد؛
// بدون این، دو بازهٔ ۳۰ دقیقه‌ایِ موازی بالا می‌آید و کارها دوبل اجرا می‌شوند
const gSched = globalThis as unknown as {
  __dkSchedulerTimer?: ReturnType<typeof setInterval> | null
  __dkFastJobsTimer?: ReturnType<typeof setInterval> | null
}
timer = gSched.__dkSchedulerTimer ?? null

// ————————————————————————————————————————————————
//  نسخهٔ ۲۵ — بروفینگ صبحگاهی استاد + نظرسنجی خودکار پس از کلاس
// ————————————————————————————————————————————————

/**
 * بروفینگ صبحگاهی استاد (نسخهٔ ۲۵) — هر روز، پنجرهٔ ۸ تا ۱۱ صبح تهران:
 * کلاس‌های امروز، تکلیف‌های سررسید امروز و عقب‌افتاده، دیاریوی نایافتهٔ
 * دیروز، تحویل‌های بی‌بازبینی و وضعیت ۳ خطِ سلامت (AI/درایو/بکاپ) — همه
 * در یک پیام با دکمه‌های میان‌بر. ضد-تکرار: یک‌بار در روزِ تهران.
 */
async function dailyMorningBrief(): Promise<void> {
  const now = new Date()
  // دور ۷۳ — یکدست‌سازی: ساعتِ دیوار از مرجعِ tz (کشِ فرمتِ همان گزینه‌ها؛ %۲۴ در مرجع)
  const hour = getTehranHour(now)
  if (hour < 8 || hour > 10) return // پنجرهٔ ۸ تا ۱۰ صبح (هر ۳۰ دقیقه چک می‌شود)

  // دور ۶۲ — نیمه‌شبِ دقیق از مرجعِ واحد (tz.ts). کپیِ محلیِ قبلی فقط ساعت و
  // دقیقه کم می‌کرد و ثانیه/میلی‌ثانیهٔ «الان» را در خود نگه می‌داشت؛ نتیجه:
  // مُهرِ dayKey در هر تیکِ ۳۰ دقیقه‌ای تازه می‌شد، CAS هر بار دوباره برنده
  // می‌شد و بروفینگ صبح تا ~۶ بار در پنجرهٔ ۸–۱۰ تکرار می‌شد (همان حادثه‌ای که
  // ادعای اتمیکِ دور ۱۳ قرار بود ببندد). مقدارِ پایدارِ tehranDayKey —
  // هم‌قالبِ sendMorningBrief در smart-reminders — ادعا را واقعاً «یک‌بار در
  // روز» می‌کند؛ هر کدام از دو بروفینگ زودتر برسد، دیگری بی‌صدا رد می‌شود.
  const midnight = tehranMidnight(now)
  const dayKey = tehranDayKey(now)

  const tg = await getTelegram()
  if (!tg?.teacherChatId) return
  // دور ۱۳ — ادعای اتمیک (CAS): الگوی «خواندن←مقایسه←نوشتن» TOCTOU بود — بوتِ
  // زمان‌بند (+۱۵ث) و اولین پولِ پنل استاد (بدون فاصلهٔ قبلی!) هر دو مقدار کهنه
  // می‌خواندند و هر دو بروفینگ می‌ساختند (شاهد: ۴ نسخه در ۱۱ دقیقه ۲۰۲۶-۱۲-۱۲).
  // ضمناً setSetting در ازدحام SQLITE_BUSY می‌توانست بی‌صدا خطا دهد → پرچم هرگز
  // نمی‌نوشت → هر پاس دوباره تولید می‌کرد.
  if (!(await claimSettingFlag('morningBriefDay', dayKey))) return

  const dayStart = midnight
  const dayEnd = new Date(midnight.getTime() + 24 * 3600_000)
  const yesterdayStart = new Date(midnight.getTime() - 24 * 3600_000)

  // ——— داده‌ها ———
  // دور ۸۱ — قدیمی‌ترین تحویلِ بی‌بازبینی (کلِ تاریخ، نه فقط ۲۴ ساعت اخیر)
  const oldestUnreviewed = await db.submission
    .findFirst({ where: { checkedAt: null, returnedAt: null, submittedAt: { lt: dayStart } }, orderBy: { submittedAt: 'asc' }, select: { submittedAt: true } })
    .catch(() => null)
  const [sessionsToday, tasksDueToday, overdueCount, diarioYesterday, unreviewed, activeStudents] = await Promise.all([
    db.session.findMany({
      where: { date: { gte: dayStart, lt: dayEnd }, status: 'held' },
      orderBy: { date: 'asc' },
      take: 8,
      include: { student: { select: { name: true } } },
    }).catch(() => []),
    db.task.findMany({
      where: { status: 'pending', dueDate: { gte: dayStart, lt: dayEnd } },
      take: 8,
      include: { student: { select: { name: true } } },
    }).catch(() => []),
    db.task.count({ where: { status: 'pending', dueDate: { lt: dayStart } } }).catch(() => 0),
    db.dailyText.findMany({
      where: { at: { gte: yesterdayStart, lt: dayStart } },
      select: { studentId: true },
      distinct: ['studentId'],
    }).catch(() => []),
    db.submission.count({ where: { submittedAt: { gte: yesterdayStart }, checkedAt: null } }).catch(() => 0),
    db.student.count({ where: { archived: false } }).catch(() => 0),
  ])

  // ——— سلامت: AI، درایو، بکاپ ———
  let aiOk = 0
  let aiTotal = 0
  try {
    const { getProvidersHealth } = await import('./ai-providers')
    const health = await getProvidersHealth()
    const configured = health.filter((p) => p.configured)
    aiTotal = configured.length
    aiOk = configured.filter((p) => p.lastOkAt && !p.breakerOpen).length || configured.filter((p) => p.keyless).length
  } catch { /* بی‌اهمیت */ }
  const driveCount = await db.googleConnection.count({ where: { status: 'active' } }).catch(() => 0)
  let backupLine = '—'
  try {
    const { getSetting: gs2 } = await import('./settings')
    const info = await gs2<{ at?: string } | null>('autoBackupLastInfo')
    if (info?.at) {
      const ageH = Math.round((Date.now() - new Date(info.at).getTime()) / 3600_000)
      backupLine = ageH <= 48 ? `${faDigits(ageH)} ساعت پیش ✅` : `${faDigits(ageH)} ساعت پیش ⚠️`
    } else {
      backupLine = 'هنوز هیچ ⚠️'
    }
  } catch { /* بی‌اهمیت */ }

  const diarioMissing = Math.max(0, activeStudents - diarioYesterday.length)

  // دور ۷۳ — یکدست‌سازی به tehranParts از مرجعِ tz؛ ضمناً ضربهٔ بیمه‌ایِ نیمه‌شب:
  // Intlِ hour12:false در ICUهایی که سیکلِ h24 می‌گیرند ساعتِ صفر را «۲۴:xx» چاپ می‌کند
  // (نکتهٔ سندِ دور ۷۱؛ در JSC/bun فعلی «۰۰:xx»)؛ tehranParts در هر runtime همیشه
  // «۰۰:xx» می‌دهد — قفلِ portable در تستِ دور ۷۳.
  const faTime = (d: Date) => {
    const p = tehranParts(d)
    return `${String(p.h).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`
  }

  // ——— متن ———
  const lines: string[] = ['☀️ <b>بروفینگ صبح — امروز چه خبر؟</b>', '']
  if (sessionsToday.length) {
    lines.push('<b>📅 کلاس‌های امروز:</b>')
    for (const s of sessionsToday) lines.push(`  ${faDigits(faTime(s.date))} — ${escapeTelegramHtml(s.student.name)} (${faDigits(s.durationMin)}د)`)
  } else {
    lines.push('📅 امروز کلاسی در برنامه نیست.')
  }
  if (tasksDueToday.length) {
    lines.push('', `<b>📋 سررسید امروز:</b> ${faDigits(tasksDueToday.length)} تکلیف`)
    for (const t of tasksDueToday.slice(0, 4)) lines.push(`  • ${escapeTelegramHtml(t.student.name)}: ${escapeTelegramHtml((t.title || '').slice(0, 40))}`)
  }
  if (overdueCount > 0) lines.push('', `⚠️ <b>عقب‌افتاده:</b> ${faDigits(overdueCount)} تکلیف از دیشب به قبل`)
  if (unreviewed > 0) lines.push(`📥 تحویلِ بی‌بازبینیِ ۲۴ ساعت اخیر: <b>${faDigits(unreviewed)}</b>`)
  // دور ۸۱ — سنِ انتظار در صفٔ بازبینی + وضعیتِ صفٔ مقاوم درایو
  if (oldestUnreviewed) {
    const ageH = Math.floor((now.getTime() - oldestUnreviewed.submittedAt.getTime()) / 3600_000)
    lines.push(`⏳ قدیمی‌ترین تحویلِ بی‌بازبینی: <b>${faDigits(ageH)} ساعت</b> — بررسی‌اش در «صفٔ بازبینی» پنل`)
  }
  try {
    const { driveOutboxStats } = await import('./drive-outbox')
    const ob = await driveOutboxStats()
    if (ob.pending > 0 || ob.dead > 0) {
      lines.push(`📮 صفٔ آینهٔ درایو: <b>${faDigits(ob.pending)}</b> معلق${ob.dead > 0 ? ` · ${faDigits(ob.dead)} مرده` : ''}`)
    }
  } catch { /* بی‌اهمیت */ }
  if (diarioMissing > 0) lines.push(`📝 شاگردهای بدون متنِ دیروز: <b>${faDigits(diarioMissing)}</b> از ${faDigits(activeStudents)}`)
  lines.push(
    '',
    '<b>🩺 سلامت:</b>',
    `  AI: ${faDigits(aiOk)} سرویس آماده از ${faDigits(aiTotal)}`,
    `  📁 درایو شاگردها: ${faDigits(driveCount)} وصل`,
    `  💾 آخرین بکاپ: ${backupLine}`
  )

  // دور ۱۳ — نسخهٔ تازه جایگزین کامل است: هر بروفینگ معلقِ قبلیِ همین چت
  // حذف شود تا هیچ کپیِ قدیمیِ گیرکرده بعد از آن تحویل نشود
  await purgePendingBriefs(tg.teacherChatId).catch(() => {})
  await sendTelegramHtml(
    tg.teacherChatId,
    lines.join('\n'),
    {
      keyboard: [
        [{ text: '📥 امروز', callbackData: 'v6:today' }, { text: '📋 تکالیف باز', callbackData: 'v6:tasks' }],
        [{ text: '🩺 وضعیت کامل', callbackData: 'mn:sys' }],
      ],
    }
  ).catch((e) => console.warn('[morning brief] send failed', e))
}

/**
 * نظرسنجی خودکار پس از کلاس (نسخهٔ ۲۵) — حلقهٔ گمشده:
 * جلسه‌ای که زمانش گذشته ولی استاد هنوز ثبتش نکرده (و نظرسنجی‌اش نرفته)
 * → شاگرد خودش ۹۰ دقیقه بعد می‌پرسیم «کلاس چطور بود؟» با کیبورد امتیاز.
 *  • ضد-تکرار: BotEvent kind='fbprompt' با detail=sessionId
 *  • اگر شاگرد بگوید «برگزار نشد»، استاد بی‌درنگ خبر می‌شود.
 *  • اگر استاد اول ثبت کند، sendSessionSurvey خودش رد می‌شود (feedback هست).
 */
async function autoSessionSurveys(): Promise<void> {
  const now = Date.now()
  const from = new Date(now - 48 * 3600_000)
  const to = new Date(now - 90 * 60_000)
  const candidates = await db.session.findMany({
    where: {
      date: { gte: from, lt: to },
      status: 'held',
      feedback: null,
      student: { telegramChatId: { not: null }, archived: false },
    },
    include: { student: { select: { id: true, name: true, telegramChatId: true } } },
    orderBy: { date: 'desc' },
    take: 6,
  }).catch(() => [])
  if (candidates.length === 0) return

  for (const s of candidates) {
    // آیا قبلاً پرامپت فرستاده‌ایم؟ (خود نظرسنجی → feedback ثبت می‌شود)
    const asked = await db.botEvent.findFirst({ where: { kind: 'fbprompt', detail: s.id }, select: { id: true } }).catch(() => null)
    if (asked) continue
    if (!s.student.telegramChatId) continue
    // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: نظرسنجی خاموش است؟ ارسال نکن (رخداد می‌خورد تا دوباره اسپم نشود)
    if (!studentNotifOnById(s.student.id, 'surveys')) continue
    // دور ۶۵ — دو تولیدکنندهٔ نظرسنجی پس از کلاس (اینجا و sendPostSessionSurvey
    // در smart-reminders) روی دو گاردِ مستقل بودند: اینجا BotEvent و آنجا CAS
    // روی Setting — نتیجه، تا دو نظرسنجی برای یک جلسه به شاگرد می‌رسید (تکرارِ
    // همان نقصِ بروفینگِ صبح که دور ۶۲ با پرچمِ مشترک بست). یک کلیدِ مشترک با
    // «مقدارِ یکسان»: هر کدام زودتر برسد می‌برد، دیگری بی‌صدا رد می‌شود؛ CAS
    // فقط مقدارِ یکسان را رد می‌کند، پس هر دو باید دقیقاً 'sent' ادعا کنند.
    if (!(await claimSettingFlag(`fbprompt:${s.id}`, 'sent'))) continue
    await db.botEvent.create({ data: { kind: 'fbprompt', chatId: s.student.telegramChatId, studentId: s.student.id, title: 'پرسش خودکار پس از کلاس', detail: s.id } }).catch(() => {})
    const { sendTelegramHtml: sendH } = await import('./telegram')
    await sendH(
      s.student.telegramChatId,
      [
        '🌟 <b>کلاس چطور بود؟</b>',
        '',
        `موضوع: ${escapeTelegramHtml((s.topics || '').slice(0, 100))}`,
        'یک امتیاز بزن تا استاد بفهمد کلاس‌ها چطور پیش می‌روند — ۱۰ ثانیه بیشتر طول نمی‌کشد.',
      ].join('\n'),
      {
        keyboard: [
          [
            { text: '😠 بد', callbackData: `fb1:${s.id}` },
            { text: '😐 متوسط', callbackData: `fb3:${s.id}` },
          ],
          [
            { text: '😊 خوب', callbackData: `fb4:${s.id}` },
            { text: '😍 عالی', callbackData: `fb5:${s.id}` },
          ],
          [{ text: '❌ برگزار نشد', callbackData: `fbno:${s.id}` }],
        ],
      }
    ).catch(() => {})
  }
}

/** هضم هوشمند هفتگی استاد — صبح شنبه (شروع هفتهٔ ایرانی) */
async function weeklyAiTeacherDigest(): Promise<void> {
  const now = new Date()
  // دور ۷۳ — گیتِ شنبه از دیوارِ تهران (۶ = شنبه، هم‌اندیسِ نقشهٔ weekday در مرجعِ tz)
  if (tehranParts(now).weekday !== 6) return
  const hour = getTehranHour(now)
  if (hour < 8 || hour > 11) return // فقط پنجرهٔ ۸ تا ۱۱ صبح

  const key = 'aiTeacherDigestWeek'
  const weekStamp = Math.floor(Date.now() / (7 * 24 * 3600_000))
  // دور ۱۳ — ادعای اتمیک (CAS) — مانند aiParentReportWeek؛ این کلید همچنین
  // به VOLATILE_SETTING_KEYS سینک اضافه شد (پوش ابر با مقدار کهنه، پرچم
  // سندباکس را برنمی‌گرداند)
  if (!(await claimSettingFlag(key, weekStamp))) return

  const tg = await getTelegram()
  if (!tg?.teacherChatId) return

  const { genTeacherDigest, buildTeacherWeeklyDigestSummary } = await import('@/lib/ai')
  // دور ۳۴ (مرحلهٔ ۲۹) — منطق دایجست مشترک با دکمهٔ ربات: یک تابع واحد
  const summary = await buildTeacherWeeklyDigestSummary()
  if (!summary) return

  try {
    const job = await genTeacherDigest(summary)
    await sendTelegramHtml(
      tg.teacherChatId,
      `📊 <b>هضم هوشمند هفته — شروع هفتهٔ خوبی باشد!</b>\n\n${escapeTelegramHtml(job.output.slice(0, 3500))}`,
      {}
    ).catch(() => {})
  } catch (e) {
    console.warn('[ai teacher digest]', e)
  }
}

/** یادآور روزانهٔ «متن روزانه بفرست» (نسخهٔ ۷) — ۱۷:۰۰ تهران، یک‌بار در روز */
async function diarioNudge(): Promise<void> {
  const { isDiarioNudgeEnabled } = await import('@/lib/ai')
  if (!(await isDiarioNudgeEnabled())) return

  const now = new Date()
  // دور ۷۳ — یکدست‌سازی به مرجعِ tz: ساعتِ دیوار از getTehranHour، نیمه‌شبِ دقیقِ
  // «امروز» از tehranMidnight (به‌جای تفریقِ دستی + صفرکردنِ دقیقهٔ محلیِ پروسه).
  // در تولید بایت‌به‌بایت هم‌ارز؛ در UTC نسخهٔ قدیمی ۳۰ دقیقه عقب می‌افتاد (سندِ دور).
  if (getTehranHour(now) !== 17) return // پنجرهٔ ساعت ۱۷ تهران (هر ۳۰ دقیقه چک می‌شود)

  // شروع «امروز» به وقت تهران — برای اینکه بفهمیم چه کسی هنوز متن نفرستاده
  const dayStart = tehranMidnight(now)
  const dayStamp = Math.floor(dayStart.getTime() / 86400_000)

  const last = await getSetting<number>('diarioNudgeDay')
  if (last === dayStamp) return
  await setSetting('diarioNudgeDay', dayStamp)

  const students = await db.student.findMany({
    where: { archived: false, status: 'active', telegramChatId: { not: null } },
    select: { id: true, name: true, telegramChatId: true, silencioUntil: true, notifPrefs: true },
  })

  let sent = 0
  for (const s of students) {
    if (isSilenced(s)) continue
    // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: یادآور متن روزانه خاموش است؟
    if (!studentNotifOn(s, 'diarioNudge')) continue
    const count = await db.dailyText.count({ where: { studentId: s.id, at: { gte: dayStart } } })
    if (count > 0) continue // امروز فرستاده — نیازی به یادآوری نیست
    const r = await sendTelegramHtml(
      s.telegramChatId!,
      [
        '📝 <b>متن روزانه‌ات هنوز نرسیده!</b>',
        '',
        `سه‌چهار جملهٔ اسپانیایی دربارهٔ امروزت بنویس و بفرست — کافی است دستور <code>/diario</code> را بزنی.`,
        'فیدبک کامل با نمره از ۲۰ برات می‌آید و استاد هم می‌بیند.',
      ].join('\n'),
      { keyboard: mainKeyboard() }
    )
    if (r.ok) sent += 1
  }
  if (sent > 0) {
    void logBotEvent({ kind: 'info', title: `یادآور متن روزانه به ${sent} شاگرد`, detail: 'diario nudge' })
  }
}

/** کوئیز روزانهٔ واژگان — برای شاگردهای تلگرامی که کارت مرور دارند (اختیاری، پیش‌فرض خاموش) */
async function dailyAiVocabQuiz(): Promise<void> {
  const { isDailyQuizEnabled, runAIJob } = await import('@/lib/ai')
  if (!(await isDailyQuizEnabled())) return
  const key = 'aiVocabQuizDay'
  const dayStamp = Math.floor(Date.now() / (24 * 3600_000))
  const last = await getSetting<number>(key)
  if (last === dayStamp) return

  // دور ۷۳ — ساعتِ دیوار از مرجعِ tz (کشِ فرمت، %۲۴ داخلی)
  const hour = getTehranHour(new Date())
  if (hour < 17 || hour > 20) return // پنجرهٔ عصر (۵ تا ۸ شب)
  // مهر ضد-تکرار فقط داخل پنجره ثبت می‌شود؛ اگر قبل از پنجره ثبت شود،
  // اولین اجرای بعد از نیمه‌شب مهر را می‌خورد و کوئیز همان روز هرگز ارسال نمی‌شود
  await setSetting(key, dayStamp)

  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null } },
    select: { id: true, name: true, level: true, telegramChatId: true, teacherId: true },
    take: 30,
  })

  for (const s of students) {
    const due = await db.vocabCard.findMany({
      where: { studentId: s.id, nextReviewAt: { lte: new Date() } },
      orderBy: { nextReviewAt: 'asc' },
      take: 5,
      select: { front: true, back: true },
    })
    if (due.length < 2) continue

    try {
      const job = await runAIJob({
        kind: 'quiz_push',
        studentId: s.id,
        teacherId: s.teacherId,
        prompt: `با این واژه‌های مرورِ امروزِ شاگرد، یک کوئیز کوتاه و سرگرم‌کننده بساز (فارسی، حداکثر ۸ خط): تعریف کوتاه، ۳ سؤال جای‌خالی با گزینه، و جواب‌ها را وارونه در خط آخر بنویس.\nواژه‌ها: ${due.map((c) => `${c.front} = ${c.back}`).join('، ')}`,
        system: 'تو معلم زبان اسپانیایی باحالی هستی که تمرین روزانهٔ کوتاه می‌فرستی. صمیمی و انگیزشی.',
        temperature: 0.8,
        maxTokens: 700,
      })
      // دور ۷۷ (جاروبِ کُدِ مرده) — «void job» باقی‌مانده بود؛ job پایین در ارسال استفاده می‌شود
      await sendTelegramHtml(
        s.telegramChatId!,
        `🎯 <b>تمرین روزانهٔ واژه‌ها — ${escapeTelegramHtml(s.name)}!</b>\n\n${escapeTelegramHtml(job.output.slice(0, 3000))}\n\n<i>مرور کامل: /tarjetas</i>`,
        {}
      ).catch(() => {})
      // ضد-اسپم بین ارسال‌ها
      await new Promise((r) => setTimeout(r, 1500))
    } catch (e) {
      console.warn('[ai vocab quiz]', s.name, e)
    }
  }
}

/** شروع زمان‌بند دائمی سرور (هر ۳۰ دقیقه + یکبار در ابتدا) */
export function startScheduler(): void {
  if (timer) return
  timer = setInterval(() => {
    runMaintenance().catch(() => {})
  }, 30 * 60_000)
  gSched.__dkSchedulerTimer = timer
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

let fastJobsTimer: ReturnType<typeof setInterval> | null = gSched.__dkFastJobsTimer ?? null

export function startFastJobs(): void {
  if (fastJobsTimer) return
  fastJobsTimer = setInterval(() => {
    void retryOutbox().catch(() => {})
    void sendScheduledMessages().catch(() => {})
    // ——— دور ۶۵ — اسنپ‌شاتِ ۳۰دقیقه‌ای در شاغل‌های سریع ———
    // رهبریِ زمان‌بند (leader) می‌تواند نگهبانِ ۳۰دقیقه‌ای را برای همیشه خاموش
    // کند (پارادوکسِ رلهٔ خودی — شرح در telegram-ha)؛ بقا داده نباید گروگانِ آن
    // باشد: اسنپ‌شاتِ دو-مکانی هر ۵ دقیقه تیک می‌خورد و خودش با
    // autoSnapshotLastAt تضعیف می‌شود (۳۰ دقیقه).
    void import('./autobackup').then(({ runSnapshotJob }) => runSnapshotJob()).catch(() => {})
    // ——— نگهبان صف (نسخهٔ ۲۵): پیام‌های مردهٔ ۷۲ساعته بازنشسته می‌شوند ———
    void import('./bot-stats').then(({ sweepDeadOutbox }) => sweepDeadOutbox()).catch(() => {})
    // ——— دور ۷۹ — صفٔ مقاوم درایو: آینه‌های شکست‌خوردهٔ گذرا با backoff نمایی ———
    // (الگوی retryOutbox دور ۷ برای آپلودهای درایو؛ هیچ فایلی با خطای گذرا گم نمی‌شود)
    void import('./drive-outbox').then(({ drainDriveOutbox }) => drainDriveOutbox()).catch(() => {})
  }, 5 * 60_000)
  gSched.__dkFastJobsTimer = fastJobsTimer
  setTimeout(() => {
    void retryOutbox().catch(() => {})
    void sendScheduledMessages().catch(() => {})
    // دور ۶۵ — اولین اسنپ‌شاتِ بوت: بلافاصله بعد از بالا آمدن، نه ۳۰ دقیقه بعد
    void import('./autobackup').then(({ runSnapshotJob }) => runSnapshotJob()).catch(() => {})
    // دور ۷۹ — اولین تخلیهٔ صف درایو: کارهای مانده از قطعی قبلی زودتر برسند
    void import('./drive-outbox').then(({ drainDriveOutbox }) => drainDriveOutbox()).catch(() => {})
  }, 60_000)
  console.log('[scheduler] fast jobs started — outbox retry & scheduled messages every 5min')
}

// ————————————————————————————————————————————————
//  شاغل‌های روزانه/هفتگی ربات نسخهٔ ۴
// ————————————————————————————————————————————————

function dayKey(d = new Date()): string {
  // دور ۷۰ — اجزاء از دیوارِ تهران (مستقل از TZ پروسه)، با همان قالبِ قدیمیِ
  // ماهِ صفر-مبنا تا پرچم‌های CASِ ثبت‌شدهٔ «lastBirthdayDay»/«lastStreakGuardDay»
  // بایت‌به‌بایت معتبر بمانند — قفل در تستِ دور ۷۰.
  const p = tehranParts(d)
  return `${p.y}-${p.m - 1}-${p.d}`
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
  // دور ۱۳ — ادعای اتمیک (CAS)
  if (!(await claimSettingFlag('lastBirthdayDay', today))) return 0

  const p = getJalaliParts(new Date())
  const students = await db.student.findMany({
    where: { archived: false, birthday: { not: null }, telegramChatId: { not: null } },
  })
  let sent = 0
  // دور ۶۲ — نامِ استاد از حلقه بیرون آمد (قبلاً برای هر تولد یک await بود)
  const teacherName = await getTeacherName()
  for (const s of students) {
    const parts = String(s.birthday).replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).split(/[/\-]/)
    const m = parseInt(parts[0], 10)
    const d = parseInt(parts[1], 10)
    if (m !== p.jm || d !== p.jd) continue
    // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: پیام تولد خاموش است؟
    if (!studentNotifOn(s, 'birthday')) continue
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
  const hour = getTehranHour(now) // دور ۷۰ — ساعتِ دیوارِ تهران، مستقل از TZ پروسه
  if (hour < 20) return 0
  const today = dayKey(now)
  // دور ۱۳ — ادعای اتمیک (CAS)
  if (!(await claimSettingFlag('lastStreakGuardDay', today))) return 0

  const students = await db.student.findMany({
    where: { archived: false, status: 'active', telegramChatId: { not: null } },
    include: { tasks: { include: { submission: true } } },
  })
  const { computeStreak } = await import('@/lib/gamify')
  const todayStart = tehranMidnight(now) // دور ۷۰ — نیمه‌شبِ تهرانِ همان روز
  let sent = 0
  for (const s of students) {
    if (isSilenced(s)) continue
    // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: محافظ زنجیره خاموش است؟
    if (!studentNotifOn(s, 'streakGuard')) continue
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
  const hour = getTehranHour(now) // دور ۷۰ — ساعتِ دیوارِ تهران، مستقل از TZ پروسه
  // پنجرهٔ ارسال: جمعه عصر تا شنبه ظهر (اگر جمعه سرور خاموش بود، شنبه صبح جبران می‌شود)
  const inWindow = (wd === 5 && hour >= 17) || (wd === 6 && hour < 12)
  if (!inWindow) return 0
  // دور ۳۱ (مرحلهٔ ۲۲ ممیزی) — مُهر پس از ارسال: قبلاً قبل از حلقهٔ ارسال
  // زده می‌شد؛ کرش وسط چارت‌ها یعنی هفتهٔ چارت گم و تا هفتهٔ بعد قفل.

  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null } },
    select: { id: true, name: true, telegramChatId: true, silencioUntil: true, notifPrefs: true },
  })
  let sent = 0
  for (const s of students) {
    if (isSilenced(s)) continue
    // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: گزارش هفتگی خاموش است؟
    if (!studentNotifOn(s, 'weeklyReport')) continue
    if (features.weeklyChart) {
      const ok = await sendChartToChat(s.telegramChatId!, s.id, s.name, 28)
      if (ok) sent += 1
    }
    if (features.resourceSuggest) {
      await suggestResourcesForStudent(s.id, s.telegramChatId!, s.name).catch(() => {})
    }
  }
  // دور ۳۱ — مُهر فقط وقتی می‌خورد که حلقه واقعاً اجرا شده باشد (حتی با
  // گیرندهٔ صفر — تا چرخهٔ نیم‌ساعته کل هفته دوباره پشتِ سر هم اجرا نشود)
  if (sent > 0 || students.length === 0 || last === null) {
    await setSetting('lastWeeklyChartAt', now.toISOString())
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
  const hour = getTehranHour(now) // دور ۷۰ — ساعتِ دیوارِ تهران، مستقل از TZ پروسه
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
  // دور ۳۱ (مرحلهٔ ۲۲ ممیزی) — مُهر پس از ارسال (قبلاً قبل از حلقه زده می‌شد؛
  // کرش وسط ارسال = هفتهٔ پلی‌لیست گم + قفل تا هفتهٔ بعد)

  const picks = audio.slice(0, 5)
  const lines = picks.map((r, i) => `${fa2(i + 1)}. ${escapeTelegramHtml(r.title)}`)
  const rows: { text: string; callback_data: string }[][] = []
  for (let i = 0; i < picks.length; i += 2) {
    rows.push(picks.slice(i, i + 2).map((r) => ({ text: r.title.slice(0, 26), callback_data: `res:${r.id}` })))
  }
  const students = await db.student.findMany({
    where: { archived: false, telegramChatId: { not: null } },
    select: { telegramChatId: true, silencioUntil: true, notifPrefs: true },
  })
  let sent = 0
  for (const s of students) {
    if (isSilenced(s)) continue
    // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: پلی‌لیست هفتگی زیر «گزارش هفتگی» است
    if (!studentNotifOn(s, 'weeklyReport')) continue
    const r = await sendTelegramHtml(
      s.telegramChatId!,
      `🎧 <b>پلی‌لیست شنیداری این هفته</b>\n\n${lines.join('\n')}\n\nروی هر کدام بزن تا فایلش بیاید — گوش دادن روزانه چند دقیقه معجزه می‌کند 🌻`,
      { keyboard: rows as never }
    )
    if (r.ok) sent += 1
  }
  if (sent > 0 || students.length === 0 || last === null) {
    await setSetting('lastWeeklyPlaylistAt', now.toISOString())
  }
  return sent
}
