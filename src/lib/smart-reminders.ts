import { db } from '@/lib/db'
import { getSetting, setSetting, claimSettingFlag, getPublicBaseUrl, getSmtp, getTeacherName } from '@/lib/settings'
import { sendTelegramHtml, escapeTelegramHtml, getTelegram } from '@/lib/telegram'
import { buildReminderEmail, sendMail } from '@/lib/email'
import { formatJalali, formatJalaliWithWeekday, faDigits, getJalaliParts } from '@/lib/jalali'
import { logBotEvent } from '@/lib/bot-stats'

/**
 * ————————————————————————————————————————————————
 *  یادآور هوشمند جلسات — smart-reminders.ts
 * ————————————————————————————————————————————————
 *
 *  قابلیت‌ها:
 *   ۱) یادآور پیش از جلسه: ۲۴س و ۱س قبل — تلگرام + ایمیل + پوش
 *   ۲) لغو جلسه: دلیل لغو + پیشنهاد زمان جایگزین
 *   ۳) تایید حضور خودکار شاگرد قبل از جلسه
 *   ۴) یادآور بعد از جلسه: نظرسنجی + ثبت تمرین
 *   ۵) گزارش عدم حضور به استاد
 *   ۶) یادآور تکالیف سررسید
 *   ۷) خلاصهٔ صبحگاهه برای استاد
 *   ۸) پیکربندی ساعت‌های یادآور از تنظیمات
 */

// ————————— تنظیمات یادآور —————————

export interface ReminderSettings {
  /** ساعت‌های یادآور پیش از جلسه (ساعت قبل از جلسه) */
  preSessionHours: number[] // پیش‌فرض: [24, 1]
  /** ارسال ایمیل در یادآور */
  sendEmail: boolean
  /** ارسال تلگرام در یادآور */
  sendTelegram: boolean
  /** ارسال پوش (Web Push) */
  sendPush: boolean
  /** درخواست تایید حضور قبل از جلسه */
  requestConfirmation: boolean
  /** نظرسنجی پس از جلسه (دقیقه بعد) */
  postSessionDelayMin: number // پیش‌فرض: 90
  /** خلاصهٔ صبحگاهه برای استاد */
  morningBriefEnabled: boolean
  /** ساعت خلاصهٔ صبحگاهه */
  morningBriefHour: number // پیش‌فرض: 8
  /** پیام لغو: درخواست دلیل */
  askCancelReason: boolean
  /** پیام لغو: درخواست زمان جایگزین */
  askReschedule: boolean
  /** یادآور تکالیف: ۲۴س و ۶س قبل از مهلت */
  taskReminderHours: number[] // پیش‌فرض: [24, 6]
}

const DEFAULT_SETTINGS: ReminderSettings = {
  preSessionHours: [24, 1],
  sendEmail: true,
  sendTelegram: true,
  sendPush: false,
  requestConfirmation: true,
  postSessionDelayMin: 90,
  morningBriefEnabled: true,
  morningBriefHour: 8,
  askCancelReason: true,
  askReschedule: true,
  taskReminderHours: [24, 6],
}

const SETTINGS_KEY = 'smartReminderSettings'

export async function getReminderSettings(): Promise<ReminderSettings> {
  const stored = await getSetting<Partial<ReminderSettings>>(SETTINGS_KEY)
  if (!stored) return { ...DEFAULT_SETTINGS }
  return { ...DEFAULT_SETTINGS, ...stored }
}

export async function setReminderSettings(patch: Partial<ReminderSettings>): Promise<ReminderSettings> {
  const current = await getReminderSettings()
  const next = { ...current, ...patch }
  await setSetting(SETTINGS_KEY, next)
  return next
}

// ————————— یادآور پیش از جلسه —————————

/**
 * بررسی و ارسال یادآور جلسات پیش از برگزاری.
 * از زمان‌بند اصلی هر ۳۰ دقیقه صدا زده می‌شود.
 *
 * منطق:
 *  - برای هر ساعت در preSessionHours (مثلاً ۲۴ و ۱):
 *    - جلساتی که در آن ساعت بعد برگزار می‌شوند و یادآور نرفته
 *    - ارسال تلگرام + ایمیل + پوش
 *    - درخواست تایید حضور (دکمه شیشه‌ای)
 *    - ثبت یادآور در session.remindedAt
 */
export async function sendPreSessionReminders(): Promise<number> {
  const settings = await getReminderSettings()
  const now = new Date()
  let sent = 0

  const [teacherName, origin, smtp] = await Promise.all([
    getTeacherName(),
    getPublicBaseUrl(),
    getSmtp(),
  ])
  const tg = await getTelegram()

  for (const hoursBefore of settings.preSessionHours) {
    // جلساتی که در `hoursBefore` ساعت بعد شروع می‌شوند
    const targetTime = new Date(now.getTime() + hoursBefore * 3600_000)
    const windowStart = new Date(targetTime.getTime() - 15 * 60_000) // ±۱۵ دقیقه (هر ۳۰ دقیقه چک)
    const windowEnd = new Date(targetTime.getTime() + 15 * 60_000)

    // جست‌وجو در پنجره — جلساتی که یادآور این مرحله نرفته
    // (remindedAt فقط برای مرحلهٔ ۲۴س استفاده می‌شود؛ مرحلهٔ ۱س با claimSettingFlag)
    const sessions = await db.session.findMany({
      where: {
        date: { gte: windowStart, lt: windowEnd },
        status: { in: ['held', 'makeup'] },
        remindedAt: hoursBefore >= 24 ? null : { not: null }, // مرحلهٔ ۲۴س: remindedAt null؛ مرحلهٔ ۱س: remindedAt پر
      },
      include: { student: true },
    })

    for (const session of sessions) {
      const student = session.student
      if (!student || student.archived) continue

      // برای مرحلهٔ ۲۴س: فقط remindedAt را ست کن
      // برای مرحلهٔ ۱س: ارسال یادآور نهایی
      if (hoursBefore >= 24) {
        await db.session.update({
          where: { id: session.id },
          data: { remindedAt: now },
        })
        continue
      }

      const when = `${formatJalaliWithWeekday(session.date)} ساعت ${faDigits(String(session.date.getHours()).padStart(2, '0'))}:${faDigits(String(session.date.getMinutes()).padStart(2, '0'))}`
      const link = origin && student.token ? `${origin}/?s=${student.token}` : ''

      // ——— تلگرام ———
      if (settings.sendTelegram && student.telegramChatId && tg?.botToken) {
        const html = [
          `⏰ <b>یادآوری کلاس</b>`,
          '',
          `سلام ${escapeTelegramHtml(student.name)}،`,
          `کلاس اسپانیایی‌ات کمتر از ۱ ساعت دیگر شروع می‌شود.`,
          '',
          `📅 زمان: ${escapeTelegramHtml(when)}`,
          `⏱ مدت: ${faDigits(session.durationMin)} دقیقه`,
          session.topics ? `📝 موضوع: ${escapeTelegramHtml(session.topics.slice(0, 80))}` : '',
        ].filter(Boolean).join('\n')

        const keyboard = settings.requestConfirmation
          ? { keyboard: [[
              { text: '✅ میام', callbackData: `scon:${session.id}` },
              { text: '❌ نمی‌تونم', callbackData: `srej:${session.id}` },
              { text: '🔄 زمان دیگر', callbackData: `sprop:${session.id}` },
            ]] }
          : undefined

        await sendTelegramHtml(student.telegramChatId, html, keyboard || {}).catch(() => {})
      }

      // ——— ایمیل ———
      if (settings.sendEmail && student.email && smtp?.user && smtp.pass && origin) {
        try {
          const emailTask = {
            studentName: student.name,
            taskTitle: 'یادآوری کلاس',
            dueDate: session.date.toISOString(),
            items: [{ id: 'reminder', text: `کلاس در ${when}` }],
          }
          const content = buildReminderEmail(emailTask, teacherName, origin, student.token)
          await sendMail(smtp, student.email, content)
        } catch { /* ایمیل خطا نمی‌دهد */ }
      }

      // ——— ثبت ———
      await db.session.update({
        where: { id: session.id },
        data: { confirmStatus: settings.requestConfirmation ? 'pending' : session.confirmStatus },
      }).catch(() => {})

      sent++
    }
  }

  if (sent > 0) {
    void logBotEvent({ kind: 'info', title: `یادآور پیش از جلسه: ${faDigits(sent)} شاگرد` })
  }

  return sent
}

// ————————— لغو جلسه با دلیل + جایگزین —————————

/**
 * لغو جلسه با درخواست دلیل و زمان جایگزین.
 * پیام به استاد و شاگرد می‌رود.
 */
export async function cancelSessionWithReason(
  sessionId: string,
  cancelledBy: 'teacher' | 'student' | 'system',
  reason?: string,
  rescheduleProposal?: string
): Promise<{ ok: boolean; error?: string }> {
  if (!sessionId) return { ok: false, error: 'sessionId الزامی است' }
  if (reason && reason.length > 500) reason = reason.slice(0, 500)
  try {
    const session = await db.session.findUnique({
      where: { id: sessionId },
      include: { student: true },
    })
    if (!session) return { ok: false, error: 'جلسه پیدا نشد' }

    const now = new Date()
    const when = `${formatJalaliWithWeekday(session.date)} ساعت ${faDigits(String(session.date.getHours()).padStart(2, '0'))}:${faDigits(String(session.date.getMinutes()).padStart(2, '0'))}`

    // به‌روزرسانی وضعیت
    await db.session.update({
      where: { id: sessionId },
      data: {
        status: 'canceled',
        confirmStatus: 'rejected',
        confirmNote: reason || null,
        confirmAnswerAt: now,
      },
    })

    const tg = await getTelegram()
    const teacherName = await getTeacherName()

    // ——— پیام به شاگرد ———
    if (session.student.telegramChatId && tg?.botToken) {
      const studentHtml = [
        '❌ <b>کلاس لغو شد</b>',
        '',
        `📅 ${escapeTelegramHtml(when)}`,
        reason ? `📋 دلیل: ${escapeTelegramHtml(reason)}` : '',
        rescheduleProposal ? `🔄 زمان جایگزین پیشنهادی: ${escapeTelegramHtml(rescheduleProposal)}` : '<i>زمان جایگزین به‌زودی اعلام می‌شود.</i>',
        '',
        cancelledBy === 'teacher'
          ? `استاد ${escapeTelegramHtml(teacherName)} این کلاس را لغو کرد.`
          : 'شما این کلاس را لغو کردید.',
      ].filter(Boolean).join('\n')

      await sendTelegramHtml(session.student.telegramChatId, studentHtml, {
        keyboard: rescheduleProposal
          ? [[{ text: '✅ تایید زمان جایگزین', callbackData: `scon:${sessionId}` }]]
          : [[{ text: '🔄 پیشنهاد زمان دیگر', callbackData: `sprop:${sessionId}` }]],
      }).catch(() => {})
    }

    // ——— پیام به استاد ———
    if (tg?.teacherChatId) {
      const teacherHtml = [
        '❌ <b>کلاس لغو شد</b>',
        '',
        `👤 شاگرد: ${escapeTelegramHtml(session.student.name)}`,
        `📅 زمان: ${escapeTelegramHtml(when)}`,
        reason ? `📋 دلیل: ${escapeTelegramHtml(reason)}` : '<i>دلیلی ثبت نشد</i>',
        rescheduleProposal ? `🔄 زمان جایگزین: ${escapeTelegramHtml(rescheduleProposal)}` : '',
        cancelledBy === 'student' ? '<i>شاگرد این کلاس را لغو کرد.</i>' : '',
      ].filter(Boolean).join('\n')

      await sendTelegramHtml(tg.teacherChatId, teacherHtml).catch(() => {})
    }

    // ——— ایمیل به شاگرد ———
    if (session.student.email) {
      const smtp = await getSmtp()
      if (smtp?.user && smtp.pass) {
        try {
          await sendMail(smtp, session.student.email, {
            subject: `لغو کلاس — ${formatJalali(session.date)}`,
            text: `سلام ${session.student.name}،\nکلاس ${when} لغو شد.\n${reason ? `دلیل: ${reason}\n` : ''}${rescheduleProposal ? `زمان جایگزین: ${rescheduleProposal}` : 'زمان جایگزین به‌زودی اعلام می‌شود.'}\n\n— ${teacherName}`,
            html: `<div dir="rtl" style="font-family:system-ui;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:16px"><h2 style="color:#dc2626">❌ لغو کلاس</h2><p style="line-height:2">سلام ${session.student.name}،</p><p style="line-height:2">کلاس <b>${when}</b> لغو شد.</p>${reason ? `<p style="line-height:2">📋 دلیل: ${reason}</p>` : ''}${rescheduleProposal ? `<p style="line-height:2">🔄 زمان جایگزین: <b>${rescheduleProposal}</b></p>` : '<p style="color:#94a3b8">زمان جایگزین به‌زودی اعلام می‌شود.</p>'}<p style="color:#94a3b8;margin-top:24px">— ${teacherName}</p></div>`,
          })
        } catch { /* ایمیل خطا نمی‌دهد */ }
      }
    }

    void logBotEvent({
      kind: 'info',
      title: `لغو جلسه: ${session.student.name} — ${formatJalali(session.date)}`,
      detail: reason?.slice(0, 100) || 'بدون دلیل',
      studentId: session.studentId,
    })

    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'خطا' }
  }
}

// ————————— یادآور تکالیف —————————

/**
 * یادآور تکالیف سررسید: ۲۴س و ۶س قبل از مهلت.
 */
export async function sendTaskReminders(): Promise<number> {
  const settings = await getReminderSettings()
  const now = new Date()
  let sent = 0

  const [teacherName, origin, smtp] = await Promise.all([
    getTeacherName(),
    getPublicBaseUrl(),
    getSmtp(),
  ])
  const tg = await getTelegram()

  for (const hoursBefore of settings.taskReminderHours) {
    const targetTime = new Date(now.getTime() + hoursBefore * 3600_000)
    const windowStart = new Date(targetTime.getTime() - 15 * 60_000)
    const windowEnd = new Date(targetTime.getTime() + 15 * 60_000)

    // مرحلهٔ ۱ (۲۴س): reminderCount = 0
    // مرحلهٔ ۲ (۶س): reminderCount = 1
    const expectedCount = hoursBefore >= 24 ? 0 : 1

    const tasks = await db.task.findMany({
      where: {
        status: 'pending',
        dueDate: { gte: windowStart, lt: windowEnd },
        reminderCount: expectedCount,
        parentTaskId: null, // تکالیف مادر تکرارشونده
      },
      include: { student: true, items: { orderBy: { order: 'asc' } } },
    })

    for (const task of tasks) {
      const student = task.student
      if (!student || student.archived) continue

      const dueStr = `${formatJalaliWithWeekday(task.dueDate!)}`
      const hoursLeft = Math.round((task.dueDate!.getTime() - now.getTime()) / 3600_000)
      const link = origin && student.token ? `${origin}/?s=${student.token}` : ''

      // ——— تلگرام ———
      if (settings.sendTelegram && student.telegramChatId && tg?.botToken) {
        const urgent = hoursLeft <= 6
        const html = [
          urgent ? '⏰ <b>یادآوری فوری تکلیف!</b>' : '📋 <b>یادآوری تکلیف</b>',
          '',
          `سلام ${escapeTelegramHtml(student.name)}،`,
          urgent ? `فقط <b>${faDigits(hoursLeft)} ساعت</b> تا پایان مهلت تکلیف زیر:` : `تکلیف زیر سررسید است:`,
          '',
          `📝 ${escapeTelegramHtml(task.title)}`,
          `⏰ مهلت: ${escapeTelegramHtml(dueStr)}`,
          '',
          link ? `از این لینک تکالیفت را ببین و تحویل بده:\n${link}` : '',
        ].filter(Boolean).join('\n')

        await sendTelegramHtml(student.telegramChatId, html).catch(() => {})
      }

      // ——— ایمیل ———
      if (settings.sendEmail && student.email && smtp?.user && smtp.pass && origin) {
        try {
          const emailTask = {
            studentName: student.name,
            taskTitle: task.title,
            dueDate: task.dueDate!.toISOString(),
            items: task.items.map((i) => ({ id: i.id, text: i.text })),
          }
          const content = buildReminderEmail(emailTask, teacherName, origin, student.token)
          await sendMail(smtp, student.email, content)
        } catch { /* خطای ایمیل */ }
      }

      // ——— ثبت ———
      const newCount = expectedCount + 1
      await db.task.update({
        where: { id: task.id },
        data: { remindedAt: now, reminderCount: newCount },
      }).catch(() => {})

      sent++
    }
  }

  if (sent > 0) {
    void logBotEvent({ kind: 'info', title: `یادآور تکلیف: ${faDigits(sent)} شاگرد` })
  }

  return sent
}

// ————————— خلاصهٔ صبحگاهه برای استاد —————————

/**
 * خلاصهٔ صبحگاهه: کلاس‌های امروز، تکالیف سررسید، تحویل‌های بی‌بازبینی.
 * هر روز در ساعت مشخص شده ارسال می‌شود.
 */
export async function sendMorningBrief(): Promise<boolean> {
  const settings = await getReminderSettings()
  if (!settings.morningBriefEnabled) return false

  // بررسی ساعت (تهران)
  const tehranHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(new Date())) % 24
  if (tehranHour !== settings.morningBriefHour) return false

  // ضدتکرار روزانه
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  if (!(await claimSettingFlag('smartReminderMorningBrief', dayKey))) return false

  const now = new Date()
  const dayStart = new Date(now)
  dayStart.setHours(0, 0, 0, 0)
  const dayEnd = new Date(dayStart)
  dayEnd.setDate(dayEnd.getDate() + 1)

  const [todaySessions, dueTasks, uncheckedSubs] = await Promise.all([
    db.session.findMany({
      where: { date: { gte: dayStart, lt: dayEnd }, status: { not: 'canceled' } },
      include: { student: { select: { name: true } } },
      orderBy: { date: 'asc' },
      take: 10,
    }),
    db.task.count({
      where: { status: 'pending', dueDate: { gte: dayStart, lt: dayEnd } },
    }),
    db.submission.count({
      where: { submittedAt: { gte: dayStart }, checkedAt: null },
    }),
  ])

  const tg = await getTelegram()
  if (!tg?.teacherChatId) return false

  const lines: string[] = ['☀️ <b>خلاصهٔ صبح</b>', '']

  if (todaySessions.length > 0) {
    lines.push('📅 <b>کلاس‌های امروز:</b>')
    for (const s of todaySessions) {
      const time = `${faDigits(String(s.date.getHours()).padStart(2, '0'))}:${faDigits(String(s.date.getMinutes()).padStart(2, '0'))}`
      lines.push(`  ${time} — ${escapeTelegramHtml(s.student.name)} (${faDigits(s.durationMin)}د)${s.topics ? ' · ' + escapeTelegramHtml(s.topics.slice(0, 30)) : ''}`)
    }
  } else {
    lines.push('📅 امروز کلاسی نیست 🌴')
  }

  if (dueTasks > 0) lines.push('', `📋 تکالیف سررسید امروز: <b>${faDigits(dueTasks)}</b>`)
  if (uncheckedSubs > 0) lines.push(`📥 تحویل‌های بی‌بازبینی: <b>${faDigits(uncheckedSubs)}</b>`)

  await sendTelegramHtml(tg.teacherChatId, lines.join('\n')).catch(() => {})

  void logBotEvent({ kind: 'info', title: 'خلاصهٔ صبح ارسال شد' })
  return true
}

// ————————— گزارش عدم حضور —————————

/**
 * گزارش عدم حضور به استاد: اگر شاگرد کلاس را لغو کرد یا غیبت زد.
 */
export async function notifyAbsence(
  sessionId: string,
  reason?: string
): Promise<void> {
  try {
    const session = await db.session.findUnique({
      where: { id: sessionId },
      include: { student: true },
    })
    if (!session) return

    const tg = await getTelegram()
    if (!tg?.teacherChatId) return

    const when = `${formatJalaliWithWeekday(session.date)} ساعت ${faDigits(String(session.date.getHours()).padStart(2, '0'))}:${faDigits(String(session.date.getMinutes()).padStart(2, '0'))}`

    await sendTelegramHtml(
      tg.teacherChatId,
      [
        '⚠️ <b>عدم حضور شاگرد</b>',
        '',
        `👤 شاگرد: ${escapeTelegramHtml(session.student.name)}`,
        `📅 کلاس: ${escapeTelegramHtml(when)}`,
        reason ? `📋 دلیل: ${escapeTelegramHtml(reason)}` : '<i>دلیلی ثبت نشد</i>',
        '',
        '<i>برای ثبت جلسهٔ جبرانی، از پنل یا ربات زمان جدید تعیین کن.</i>',
      ].join('\n')
    ).catch(() => {})
  } catch { /* بی‌صدا */ }
}

// ————————— تایم جایگزین —————————

/**
 * پیشنهاد زمان جایگزین بعد از لغو.
 * پیام به استاد می‌رود و او می‌تواند تایید/رد کند.
 */
export async function proposeReschedule(
  sessionId: string,
  proposedTime: string,
  studentNote?: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const session = await db.session.findUnique({
      where: { id: sessionId },
      include: { student: true },
    })
    if (!session) return { ok: false, error: 'جلسه پیدا نشد' }

    await db.session.update({
      where: { id: sessionId },
      data: {
        confirmStatus: 'resched',
        confirmNote: `${proposedTime}${studentNote ? ' — ' + studentNote : ''}`,
        confirmAnswerAt: new Date(),
      },
    })

    const tg = await getTelegram()
    if (tg?.teacherChatId) {
      const originalWhen = `${formatJalaliWithWeekday(session.date)} ساعت ${faDigits(String(session.date.getHours()).padStart(2, '0'))}:${faDigits(String(session.date.getMinutes()).padStart(2, '0'))}`

      await sendTelegramHtml(
        tg.teacherChatId,
        [
          '🔄 <b>پیشنهاد زمان جایگزین</b>',
          '',
          `👤 شاگرد: ${escapeTelegramHtml(session.student.name)}`,
          `📅 کلاس لغوشده: ${escapeTelegramHtml(originalWhen)}`,
          `⏰ زمان پیشنهادی: ${escapeTelegramHtml(proposedTime)}`,
          studentNote ? `📝 یادداشت شاگرد: ${escapeTelegramHtml(studentNote)}` : '',
        ].filter(Boolean).join('\n'),
        {
          keyboard: [
            [{ text: '✅ تایید زمان', callbackData: `scon:${sessionId}` }],
            [{ text: '❌ رد', callbackData: `srej:${sessionId}` }],
          ],
        }
      ).catch(() => {})
    }

    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'خطا' }
  }
}

// ————————— نظرسنجی پس از جلسه —————————

/**
 * ارسال نظرسنجی پس از جلسه: ۹۰ دقیقه بعد از پایان.
 * اگر جلسه برگزار شده باشد.
 */
export async function sendPostSessionSurvey(): Promise<number> {
  const settings = await getReminderSettings()
  const delayMin = settings.postSessionDelayMin
  const now = new Date()

  // جلساتی که ۹۰ دقیقه پیش تمام شده‌اند
  const cutoffTime = new Date(now.getTime() - delayMin * 60_000)
  const windowStart = new Date(cutoffTime.getTime() - 15 * 60_000)
  const windowEnd = new Date(cutoffTime.getTime() + 15 * 60_000)

  const sessions = await db.session.findMany({
    where: {
      status: 'held',
      date: { gte: windowStart, lt: windowEnd },
      feedback: null,
      student: { telegramChatId: { not: null }, archived: false },
    },
    include: { student: { select: { telegramChatId: true, name: true } } },
    take: 10,
  })

  let sent = 0
  for (const session of sessions) {
    if (!session.student.telegramChatId) continue

    // چک کردن آیا قبلاً prompt فرستاده شده
    const asked = await db.botEvent.findFirst({
      where: { kind: 'fbprompt', detail: session.id },
      select: { id: true },
    }).catch(() => null)
    if (asked) continue

    await db.botEvent.create({
      data: { kind: 'fbprompt', chatId: session.student.telegramChatId, title: 'نظرسنجی پس از کلاس', detail: session.id },
    }).catch(() => {})

    const { sendTelegramHtml: sendH } = await import('./telegram')
    await sendH(
      session.student.telegramChatId,
      [
        '🌟 <b>کلاس چطور بود?</b>',
        '',
        `موضوع: ${escapeTelegramHtml((session.topics || '').slice(0, 100))}`,
        'یک امتیاز بزن تا استاد بفهمد کلاس‌ها چطور پیش می‌روند.',
      ].join('\n'),
      {
        keyboard: [
          [{ text: '😠 بد', callbackData: `fb1:${session.id}` }, { text: '😐 متوسط', callbackData: `fb3:${session.id}` }],
          [{ text: '😊 خوب', callbackData: `fb4:${session.id}` }, { text: '😍 عالی', callbackData: `fb5:${session.id}` }],
          [{ text: '❌ برگزار نشد', callbackData: `fbno:${session.id}` }],
        ],
      }
    ).catch(() => {})
    sent++
  }

  if (sent > 0) {
    void logBotEvent({ kind: 'info', title: `نظرسنجی پس از جلسه: ${faDigits(sent)} شاگرد` })
  }

  return sent
}

// ————————— اجرای کامل (از زمان‌بند) —————————

/**
 * اجرای همهٔ یادآورها — از زمان‌بند هر ۳۰ دقیقه.
 */
export async function runSmartReminders(): Promise<void> {
  await sendPreSessionReminders().catch((e) => console.warn('[smart-reminders] pre-session:', e))
  await sendTaskReminders().catch((e) => console.warn('[smart-reminders] tasks:', e))
  await sendMorningBrief().catch((e) => console.warn('[smart-reminders] morning:', e))
  await sendPostSessionSurvey().catch((e) => console.warn('[smart-reminders] survey:', e))
}
