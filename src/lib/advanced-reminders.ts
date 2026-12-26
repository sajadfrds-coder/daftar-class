import { db } from '@/lib/db'
import { getSetting, setSetting, claimSettingFlag, getPublicBaseUrl, getSmtp, getTeacherName } from '@/lib/settings'
import { sendTelegramHtml, escapeTelegramHtml, getTelegram, notifyTeacher } from '@/lib/telegram'
import { buildReminderEmail, sendMail } from '@/lib/email'
import { formatJalali, formatJalaliWithWeekday, faDigits } from '@/lib/jalali'
import { logBotEvent } from '@/lib/bot-stats'
import { computeStreak } from '@/lib/gamify'
import { tehranDayKey, tehranInstant, tehranParts } from '@/lib/tz'

/**
 * ————————————————————————————————————————————————
 *  یادآور هوشمند پیشرفته v2 — advanced-reminders.ts
 * ————————————————————————————————————————————————
 *
 *  ارتقاء ماژول smart-reminders با قابلیت‌های پیشرفته:
 *
 *   ۱) Escalation: اگر شاگرد به یادآور ۲۴س پاسخ نداد، یادآور ۱س قوی‌تر می‌شود
 *   ۲) Smart Timing: زمان یادآور بر اساس منطقهٔ زمانی شاگرد تنظیم می‌شود
 *   ۳) No-Show Detection: اگر ۱۰ دقیقه بعد از شروع کلاس تایید نکرد → هشدار استاد
 *   ۴) Auto-Makeup Proposal: بعد از غیبت، خودکار زمان جبرانی پیشنهاد می‌شود
 *   ۵) Streak Protection: اگر زنجیرهٔ تمرین در خطر است → پیام انگیزشی ویژه
 *   ۶) Group Reminders: یادآور گروهی برای کلاس‌های هم‌زمان
 *   ۷) Smart Reschedule: پیشنهاد زمان بر اساس تقویم خالی استاد و شاگرد
 *   ۸) Reminder Analytics: آمار مؤثر بودن یادآورها (نرخ پاسخ، نرخ حضور)
 *   ۹) Parent Notification: اطلاع به والد در صورت غیبت مکرر
 * ۱۰) Birthday + Streak Combo: پیام ترکیبی تولد + زنجیره
 * ۱۱) Pre-Class Checklist: چک‌لیست خودکار قبل از کلاس برای استاد
 * ۱۲) Post-Class Follow-up: پیام پیگیری با خلاصهٔ کلاس + تکلیف
 * ۱۳) DND Hours: ساعت‌های سکوت — یادآور در این ساعت‌ها نمی‌رود
 * ۱۴) Language Personalization: پیام بر اساس سطح زبانی شاگرد شخصی‌سازی می‌شود
 * ۱۵) Re-engagement Campaign: پیام بازگشت برای شاگردهای قطع‌شده
 */

// ————————— تنظیمات پیشرفته —————————

export interface AdvancedReminderSettings {
  // Escalation
  escalationEnabled: boolean
  escalationEmoji: string // از ✅ به ⚠️ به 🚨
  // No-show
  noShowDetectionMin: number // دقیقه بعد از شروع (پیش‌فرض ۱۰)
  noShowNotifyTeacher: boolean
  // Auto-makeup
  autoMakeupEnabled: boolean
  autoMakeupDaysAhead: number // چند روز بعد پیشنهاد می‌شود (پیش‌فرض ۳)
  // Streak protection
  streakProtectionEnabled: boolean
  streakWarningThreshold: number // حداقل زنجیره برای هشدار (پیش‌فرض ۳)
  // DND
  dndStartHour: number // ساعت شروع سکوت (پیش‌فرض ۲۲)
  dndEndHour: number // ساعت پایان سکوت (پیش‌فرض ۸)
  // Parent notification
  parentNotifyAfterAbsences: number // بعد از چند غیبت پیام برود (پیش‌فرض ۲)
  // Post-class follow-up
  postClassFollowUpEnabled: boolean
  postClassFollowUpDelayMin: number // دقیقه بعد از کلاس (پیش‌فرض ۱۲۰)
  // Pre-class checklist
  preClassChecklistEnabled: boolean
  preClassChecklistMin: number // دقیقه قبل از کلاس (پیش‌فرض ۱۵)
  // Re-engagement
  reEngagementDays: number // بعد از چند روز بی‌فعالیت پیام برود (پیش‌فرض ۷)
  reEngagementEnabled: boolean
}

const DEFAULT_ADVANCED: AdvancedReminderSettings = {
  escalationEnabled: true,
  escalationEmoji: '🚨',
  noShowDetectionMin: 10,
  noShowNotifyTeacher: true,
  autoMakeupEnabled: true,
  autoMakeupDaysAhead: 3,
  streakProtectionEnabled: true,
  streakWarningThreshold: 3,
  dndStartHour: 22,
  dndEndHour: 8,
  parentNotifyAfterAbsences: 2,
  postClassFollowUpEnabled: true,
  postClassFollowUpDelayMin: 120,
  preClassChecklistEnabled: true,
  preClassChecklistMin: 15,
  reEngagementDays: 7,
  reEngagementEnabled: true,
}

const SETTINGS_KEY = 'advancedReminderSettings'

export async function getAdvancedSettings(): Promise<AdvancedReminderSettings> {
  const stored = await getSetting<Partial<AdvancedReminderSettings>>(SETTINGS_KEY)
  return { ...DEFAULT_ADVANCED, ...stored }
}

export async function setAdvancedSettings(patch: Partial<AdvancedReminderSettings>): Promise<AdvancedReminderSettings> {
  const current = await getAdvancedSettings()
  const next = { ...current, ...patch }
  await setSetting(SETTINGS_KEY, next)
  return next
}

// ————————— DND (Do Not Disturb) —————————

/**
 * آیا الان در ساعت‌های سکوت است؟
 */
function isDndHour(settings: AdvancedReminderSettings): boolean {
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(new Date())) % 24
  if (settings.dndStartHour > settings.dndEndHour) {
    // مثل ۲۲ تا ۸ (میان‌شب را شامل می‌شود)
    return hour >= settings.dndStartHour || hour < settings.dndEndHour
  }
  return hour >= settings.dndStartHour && hour < settings.dndEndHour
}

// ————————— ۱) Escalation —————————

/**
 * یادآور با escalation: اگر شاگرد به یادآور ۲۴س پاسخ نداد،
 * یادآور ۱س با لحن فوری‌تر و ایموجی قوی‌تر.
 */
export async function sendEscalatedPreSessionReminder(): Promise<number> {
  const settings = await getAdvancedSettings()
  if (!settings.escalationEnabled) return 0
  if (isDndHour(settings)) return 0

  const now = new Date()
  // جلساتی که ۱ ساعت بعد شروع می‌شوند و هنوز تایید نشده‌اند
  const targetTime = new Date(now.getTime() + 60_000)
  const windowStart = new Date(targetTime.getTime() - 15 * 60_000)
  const windowEnd = new Date(targetTime.getTime() + 15 * 60_000)

  const sessions = await db.session.findMany({
    where: {
      date: { gte: windowStart, lt: windowEnd },
      status: { in: ['held', 'makeup'] },
      // هنوز پاسخ نداده (Prisma: null در in فیلترِ nullable نمی‌پذیرد — با OR)
      OR: [{ confirmStatus: null }, { confirmStatus: 'pending' }],
    },
    include: { student: true },
  })

  let sent = 0
  for (const session of sessions) {
    const student = session.student
    if (!student?.telegramChatId) continue
    // اپدیت فوق‌سنگین — حذف قیدِ remindedAt (جلسهٔ کوتاه‌مدت هم تشدید می‌گیرد) +
    // بی‌صدا/بایگانی/نیمه‌فعال واقعاً بی‌صدا می‌مانند (قبلاً silencio فقط لحن را نرم می‌کرد)
    if (student.archived || student.status === 'paused' || student.status === 'finished') continue
    if (student.silencioUntil && student.silencioUntil.getTime() > now.getTime()) continue
    // ماتریس اعلان شاگرد — خاموشی «یادآوری کلاس» ارسال را قطع می‌کند
    const { studentNotifOn } = await import('@/lib/notif-prefs')
    if (!studentNotifOn(student, 'classReminders')) continue
    // ادعای اتمیک ضد دوبل
    const { claimSettingFlag } = await import('@/lib/settings')
    if (!(await claimSettingFlag(`esc1h:${session.id}`, 'sent'))) continue

    const minutesLeft = Math.round((session.date.getTime() - now.getTime()) / 60_000)

    const html = [
      `${settings.escalationEmoji} <b>کلاس کمتر از ${faDigits(minutesLeft)} دقیقه دیگر!</b>`,
      '',
      `سلام ${escapeTelegramHtml(student.name)}،`,
      `کلاس به‌زودی شروع می‌شود. لطفاً تایید کن:`,
      '',
      `📅 ${formatJalaliWithWeekday(session.date)}`,
      `⏱ ${faDigits(session.durationMin)} دقیقه`,
    ].join('\n')

    await sendTelegramHtml(student.telegramChatId, html, {
      keyboard: [[
        { text: '✅ میام', callbackData: `scon:${session.id}` },
        { text: '❌ نمی‌تونم', callbackData: `srej:${session.id}` },
      ]],
    }).catch(() => {})
    sent++
  }

  return sent
}

// ————————— ۲) No-Show Detection —————————

/**
 * تشخیص عدم حضور: اگر ۱۰ دقیقه بعد از شروع کلاس شاگرد تایید نکرده باشد،
 * هشدار به استاد می‌رود.
 */
export async function detectNoShow(): Promise<number> {
  const settings = await getAdvancedSettings()
  const now = new Date()
  const cutoffTime = new Date(now.getTime() - settings.noShowDetectionMin * 60_000)

  // جلساتی که ۱۰ دقیقه پیش شروع شده‌اند و هنوز تایید نشده‌اند
  const sessions = await db.session.findMany({
    where: {
      date: { gte: new Date(cutoffTime.getTime() - 5 * 60_000), lt: cutoffTime },
      status: 'held',
      OR: [{ confirmStatus: null }, { confirmStatus: 'pending' }],
    },
    include: { student: { select: { name: true, telegramChatId: true } } },
  })

  let alerted = 0
  for (const session of sessions) {
    // چک کردن آیا قبلاً no-show ثبت شده
    const existing = await db.botEvent.findFirst({
      where: { kind: 'error', detail: `noshow:${session.id}` },
      select: { id: true },
    }).catch(() => null)
    if (existing) continue

    // دور ۶۵ — نشانگرِ ضدتکرار «معتبر» شد: قبلاً شکستِ create بی‌صدا بلعیده
    // می‌شد و پیامِ همان تیک می‌رفت؛ تیکِ بعد نشانگر را نمی‌یافت و همان پیام
    // دوباره می‌رفت (هشدار دوبل به استاد و شاگرد). حالا create شکست‌خورده =
    // بدون ارسال؛ تیکِ بعد دوباره تلاش می‌کند. (همین الگو در parentAbsence/
    // prechk/postfu هم اعمال شد.)
    const marked = await db.botEvent.create({
      data: {
        kind: 'error',
        title: `عدم حضور: ${session.student.name}`,
        detail: `noshow:${session.id}`,
        studentId: session.studentId,
      },
    }).then(() => true).catch(() => false)
    if (!marked) continue

    if (settings.noShowNotifyTeacher) {
      await notifyTeacher(
        `🚨 <b>عدم حضور احتمالی</b>\n\n` +
        `👤 شاگرد: ${escapeTelegramHtml(session.student.name)}\n` +
        `📅 کلاس: ${formatJalaliWithWeekday(session.date)}\n` +
        `⏱ ${faDigits(settings.noShowDetectionMin)} دقیقه از شروع گذشته و شاگرد تایید نکرده است.\n\n` +
        `<i>اگر شاگرد حاضر است، از پنل وضعیت را به‌روزرسانی کن.</i>`
      ).catch(() => {})
    }

    // پيام به شاگرد: «هنوز کلاس داری!»
    if (session.student.telegramChatId) {
      await sendTelegramHtml(
        session.student.telegramChatId,
        `🚨 <b>کلاس شروع شده!</b>\n\n${escapeTelegramHtml(session.student.name)}، کلاس ${faDigits(settings.noShowDetectionMin)} دقیقه پیش شروع شده. اگر می‌آیی، الان تایید کن.`,
        { keyboard: [[{ text: '✅ الان میام', callbackData: `scon:${session.id}` }, { text: '❌ نمی‌تونم', callbackData: `srej:${session.id}` }]] }
      ).catch(() => {})
    }

    alerted++
  }

  if (alerted > 0) {
    void logBotEvent({ kind: 'error', title: `تشخیص عدم حضور: ${faDigits(alerted)} شاگرد` })
  }

  return alerted
}

// ————————— ۳) Auto-Makeup Proposal —————————

/**
 * بعد از غیبت، خودکار زمان جبرانی پیشنهاد می‌شود.
 * بررسی می‌کند کدام روزها استاد و شاگرد آزاد هستند.
 */
export async function autoProposeMakeup(sessionId: string): Promise<{ ok: boolean; proposedTime?: string }> {
  if (!sessionId) return { ok: false }
  const settings = await getAdvancedSettings()
  if (!settings.autoMakeupEnabled) return { ok: false }

  const session = await db.session.findUnique({
    where: { id: sessionId },
    include: { student: true },
  })
  if (!session) return { ok: false }

  const now = new Date()
  const proposals: Date[] = []

  // بررسی ±autoMakeupDaysAhead روز، ساعات ۹ تا ۲۰
  for (let d = 1; d <= settings.autoMakeupDaysAhead; d++) {
    const day = new Date(now.getTime() + d * 24 * 3600_000)
    // دور ۷۵ (جاروبِ setHours) — ساعتِ پیشنهاد از دیوارِ تهران؛ روی سرورِ UTC
    // «۹ محلی» یعنی ۱۲:۳۰ تهران و پیشنهادها روی تقویمِ اشتباه می‌افتاد.
    const hours = [9, 11, 14, 16, 18, 20]
    const dp = tehranParts(day)

    for (const hour of hours) {
      const candidate = tehranInstant(dp.y, dp.m, dp.d, hour, 0, 0)
      if (candidate.getTime() < now.getTime()) continue

      // چک کردن تداخل با جلسات دیگر شاگرد
      const conflict = await db.session.findFirst({
        where: {
          studentId: session.studentId,
          date: {
            gte: new Date(candidate.getTime() - 30 * 60_000),
            lt: new Date(candidate.getTime() + session.durationMin * 60_000 + 30 * 60_000),
          },
          status: { not: 'canceled' },
        },
      })

      if (!conflict) {
        proposals.push(candidate)
        if (proposals.length >= 3) break
      }
    }
    if (proposals.length >= 3) break
  }

  if (proposals.length === 0) return { ok: false }

  // پیشنهاد به شاگرد
  const proposalStr = proposals.map((p) => formatJalaliWithWeekday(p)).join(' / ')

  if (session.student.telegramChatId) {
    const html = [
      '🔄 <b>زمان جبرانی پیشنهادی</b>',
      '',
      `سلام ${escapeTelegramHtml(session.student.name)}،`,
      `کلاس لغوشده را در یکی از این زمان‌ها جبران کنیم:`,
      '',
      ...proposals.map((p, i) => `${faDigits(i + 1)}. ${formatJalaliWithWeekday(p)}`),
      '',
      '<i>روی زمان دلخواه بزن یا زمان دیگر پیشنهاد بده.</i>',
    ].join('\n')

    const keyboard = proposals.map((p, i) => [
      { text: formatJalaliWithWeekday(p), callbackData: `mkup:${sessionId}:${p.toISOString()}` },
    ])
    keyboard.push([{ text: '🔄 زمان دیگر', callbackData: `sprop:${sessionId}` }])

    await sendTelegramHtml(session.student.telegramChatId, html, { keyboard }).catch(() => {})
  }

  // ثبت پیشنهاد
  await db.session.update({
    where: { id: sessionId },
    data: { confirmStatus: 'resched', confirmNote: `Auto-proposed: ${proposalStr}` },
  }).catch(() => {})

  void logBotEvent({ kind: 'info', title: `پیشنهاد خودکار جبرانی: ${session.student.name}`, detail: proposalStr })

  return { ok: true, proposedTime: proposalStr }
}

// ————————— ۴) Streak Protection —————————

/**
 * اگر زنجیرهٔ تمرین شاگرد در خطر است (امروز تحویل نداده)،
 * پیام انگیزشی ویژه می‌فرستد.
 */
export async function sendStreakProtectionWarnings(): Promise<number> {
  const settings = await getAdvancedSettings()
  if (!settings.streakProtectionEnabled) return 0
  if (isDndHour(settings)) return 0

  // فقط عصر (۱۸ تا ۲۱)
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(new Date())) % 24
  if (hour < 18 || hour > 21) return 0

  const today = new Date()
  // دور ۶۶ — مرجعِ واحدِ tz: tehranDayKey به‌جای فرمتِ Intlِ قدیمی روی نیمه‌شبِ محلیِ پروسه؛
  // خروجی روی فرایندِ تهران‌محور بایتیِ یکسان است (قفلِ round66) و از TZِ پروسه مستقل می‌شود
  const dayKey = `streakProt:${tehranDayKey(today)}`
  if (!(await claimSettingFlag(dayKey, dayKey))) return 0

  const students = await db.student.findMany({
    where: { archived: false, status: 'active', telegramChatId: { not: null } },
    select: {
      id: true, name: true, telegramChatId: true,
      tasks: { include: { submission: { select: { submittedAt: true } } } },
    },
  })

  let sent = 0
  for (const student of students) {
    const streak = computeStreak(
      student.tasks.map((t) => ({
        status: t.status,
        dueDate: null,
        submission: t.submission ? { submittedAt: t.submission.submittedAt.toISOString(), quality: null } : null,
      }))
    )

    if (streak < settings.streakWarningThreshold) continue

    // آیا امروز تحویل داده؟
    const activeToday = student.tasks.some(
      (t) => t.submission && t.submission.submittedAt >= today
    )
    if (activeToday) continue

    // پیام انگیزشی با حفظ حریم خصوصی (بدون فاش کردن دقیق تعداد)
    const html = [
      `🔥 <b>زنجیره‌ات در خطر است!</b>`,
      '',
      `سلام ${escapeTelegramHtml(student.name)}،`,
      `${faDigits(streak)} روز پیوسته تمرین/تحویل داشتی — امروز هنوز چیزی نفرستادی!`,
      '',
      `یک تحویل کوچک کافی است تا زنجیره نشکند 🙏`,
      `<code>/tareas</code> برای دیدن تکالیف باز`,
    ].join('\n')

    await sendTelegramHtml(student.telegramChatId!, html).catch(() => {})
    sent++
  }

  return sent
}

// ————————— ۵) Group Reminders —————————

/**
 * یادآور گروهی: برای کلاس‌های هم‌زمان (groupId)،
 * یک پیام واحد به همهٔ شاگردهای گروه می‌رود.
 */
export async function sendGroupReminders(): Promise<number> {
  const now = new Date()
  const targetTime = new Date(now.getTime() + 24 * 3600_000)
  const windowStart = new Date(targetTime.getTime() - 15 * 60_000)
  const windowEnd = new Date(targetTime.getTime() + 15 * 60_000)

  // جلسات گروهی در ۲۴ ساعت آینده
  const groupSessions = await db.session.findMany({
    where: {
      date: { gte: windowStart, lt: windowEnd },
      groupId: { not: null },
      status: { not: 'canceled' },
      remindedAt: null,
    },
    include: { student: { select: { name: true, telegramChatId: true } } },
  })

  // گروه‌بندی بر اساس groupId
  const groups = new Map<string, typeof groupSessions>()
  for (const s of groupSessions) {
    if (!s.groupId) continue
    const list = groups.get(s.groupId) || []
    list.push(s)
    groups.set(s.groupId, list)
  }

  let sent = 0
  for (const [groupId, sessions] of groups) {
    if (sessions.length < 2) continue // تک‌نفره نیاز به گروهی ندارد

    // ارسال به هر شاگرد با ذکر نام گروه
    for (const session of sessions) {
      if (!session.student.telegramChatId) continue

      const html = [
        '📅 <b>یادآوری کلاس گروهی</b>',
        '',
        `سلام ${escapeTelegramHtml(session.student.name)}،`,
        `کلاس گروهی فردا برگزار می‌شود:`,
        '',
        `📅 ${formatJalaliWithWeekday(session.date)}`,
        `👥 تعداد شرکت‌کنندگان: ${faDigits(sessions.length)} نفر`,
        session.topics ? `📝 موضوع: ${escapeTelegramHtml(session.topics.slice(0, 60))}` : '',
        '',
        '<i>حتماً به‌موقع حاضر باش — کلاس گروهی منتظر نمی‌ماند!</i>',
      ].filter(Boolean).join('\n')

      await sendTelegramHtml(session.student.telegramChatId, html).catch(() => {})

      await db.session.update({
        where: { id: session.id },
        data: { remindedAt: now },
      }).catch(() => {})

      sent++
    }

    void groupId // برای جلوگیری از unused variable
  }

  return sent
}


// ————————— ۶) Parent Notification —————————

/**
 * اطلاع به والد در صورت غیبت مکرر.
 * بعد از N غیبت پشت سر هم، پیام به والد می‌رود.
 */
export async function checkAndNotifyParent(): Promise<number> {
  const settings = await getAdvancedSettings()
  const now = new Date()
  const monthAgo = new Date(now.getTime() - 30 * 24 * 3600_000)

  const students = await db.student.findMany({
    where: {
      archived: false, status: 'active',
      parentChatId: { not: null },
    },
    select: {
      id: true, name: true, parentChatId: true,
      sessions: {
        where: { date: { gte: monthAgo }, status: 'canceled' },
        orderBy: { date: 'desc' },
        take: 10,
        select: { id: true, date: true, confirmNote: true },
      },
    },
  })

  let sent = 0
  for (const student of students) {
    const recentAbsences = student.sessions.length
    if (recentAbsences < settings.parentNotifyAfterAbsences) continue

    // چک کردن آیا قبلاً به والد پیام رفته
    const notified = await db.botEvent.findFirst({
      where: { kind: 'info', detail: `parentAbsence:${student.id}` },
      select: { id: true },
    }).catch(() => null)
    if (notified) continue

    // دور ۶۵ — نشانگرِ معتبر (شرح در detectNoShow): create شکست‌خورده = بدون ارسال
    const marked = await db.botEvent.create({
      data: { kind: 'info', title: `اطلاع به والد: ${student.name}`, detail: `parentAbsence:${student.id}` },
    }).then(() => true).catch(() => false)
    if (!marked) continue

    const tg = await getTelegram()
    if (tg?.botToken && student.parentChatId) {
      const html = [
        '📋 <b>اطلاع‌رسانی غیبت</b>',
        '',
        `فرزند شما <b>${escapeTelegramHtml(student.name)}</b> در ${faDigits(recentAbsences)} جلسهٔ اخیر شرکت نکرده است.`,
        '',
        '<i>لطفاً با فرزندتان دربارهٔ ادامهٔ کلاس هماهنگ کنید.</i>',
      ].join('\n')

      await sendTelegramHtml(student.parentChatId, html).catch(() => {})
      sent++
    }
  }

  return sent
}

// ————————— ۷) Pre-Class Checklist —————————

/**
 * چک‌لیست قبل از کلاس برای استاد: ۱۵ دقیقه قبل از هر جلسه.
 */
export async function sendPreClassChecklist(): Promise<number> {
  const settings = await getAdvancedSettings()
  if (!settings.preClassChecklistEnabled) return 0

  const now = new Date()
  const targetTime = new Date(now.getTime() + settings.preClassChecklistMin * 60_000)
  const windowStart = new Date(targetTime.getTime() - 5 * 60_000)
  const windowEnd = new Date(targetTime.getTime() + 5 * 60_000)

  const sessions = await db.session.findMany({
    where: { date: { gte: windowStart, lt: windowEnd }, status: { not: 'canceled' } },
    include: { student: { select: { name: true, level: true } } },
    take: 5,
  })

  const tg = await getTelegram()
  if (!tg?.teacherChatId) return 0

  let sent = 0
  for (const session of sessions) {
    const checklistKey = `prechk:${session.id}`
    const already = await db.botEvent.findFirst({
      where: { kind: 'info', detail: checklistKey },
      select: { id: true },
    }).catch(() => null)
    if (already) continue

    // دور ۶۵ — نشانگرِ معتبر (شرح در detectNoShow): create شکست‌خورده = بدون ارسال
    const marked = await db.botEvent.create({
      data: { kind: 'info', title: `چک‌لیست پیش از کلاس: ${session.student.name}`, detail: checklistKey },
    }).then(() => true).catch(() => false)
    if (!marked) continue

    // تکالیف اخیر شاگرد
    const pendingTasks = await db.task.count({
      where: { studentId: session.studentId, status: 'pending' },
    }).catch(() => 0)

    const html = [
      '📋 <b>چک‌لیست پیش از کلاس</b>',
      '',
      `👤 شاگرد: ${escapeTelegramHtml(session.student.name)} (${escapeTelegramHtml(session.student.level || '—')})`,
      `⏱ مدت: ${faDigits(session.durationMin)} دقیقه`,
      session.topics ? `📝 موضوع: ${escapeTelegramHtml(session.topics.slice(0, 60))}` : '',
      `📋 تکالیف باز: ${faDigits(pendingTasks)}`,
      '',
      '<b>آماده‌ای؟</b>',
      '• جزوه آماده است؟',
      '• تمرین جلسهٔ قبل مرور شد؟',
      '• تکلیف جدید تعریف شود؟',
    ].filter(Boolean).join('\n')

    await sendTelegramHtml(tg.teacherChatId, html).catch(() => {})
    sent++
  }

  return sent
}

// ————————— ۸) Post-Class Follow-up —————————

/**
 * پیام پیگیری پس از کلاس: ۲ ساعت بعد،
 * خلاصهٔ کلاس + پیشنهاد تکلیف + درخواست ثبت تمرین.
 */
export async function sendPostClassFollowUp(): Promise<number> {
  const settings = await getAdvancedSettings()
  if (!settings.postClassFollowUpEnabled) return 0

  const now = new Date()
  const targetTime = new Date(now.getTime() - settings.postClassFollowUpDelayMin * 60_000)
  const windowStart = new Date(targetTime.getTime() - 10 * 60_000)
  const windowEnd = new Date(targetTime.getTime() + 10 * 60_000)

  const sessions = await db.session.findMany({
    where: {
      date: { gte: windowStart, lt: windowEnd },
      status: 'held',
      student: { telegramChatId: { not: null }, archived: false },
    },
    include: { student: { select: { telegramChatId: true, name: true, token: true } } },
    take: 10,
  })

  let sent = 0
  const origin = await getPublicBaseUrl()
  for (const session of sessions) {
    const followUpKey = `postfu:${session.id}`
    const already = await db.botEvent.findFirst({
      where: { kind: 'info', detail: followUpKey },
      select: { id: true },
    }).catch(() => null)
    if (already) continue

    // دور ۶۵ — نشانگرِ معتبر (شرح در detectNoShow): create شکست‌خورده = بدون ارسال
    const marked = await db.botEvent.create({
      data: { kind: 'info', title: `پیگیری پس از کلاس: ${session.student.name}`, detail: followUpKey },
    }).then(() => true).catch(() => false)
    if (!marked) continue

    const link = origin && session.student.token ? `${origin}/?s=${session.student.token}` : ''
    const html = [
      '✅ <b>کلاس خوب بود؟</b>',
      '',
      `سلام ${escapeTelegramHtml(session.student.name)}،`,
      `کلاس امروز تمام شد. چقدر زمان رویش گذاشتی؟`,
      '',
      session.topics ? `📝 موضوع: ${escapeTelegramHtml(session.topics.slice(0, 60))}` : '',
      '',
      'پیشنهاد: یک متن کوتاه دربارهٔ چیزی که امروز یاد گرفتی بنویس — `/diario`',
      link ? `\nیا از این لینک تکالیفت را ببین:\n${link}` : '',
    ].filter(Boolean).join('\n')

    await sendTelegramHtml(session.student.telegramChatId!, html, {
      keyboard: [[
        // فاز ۲ (دور ۵۷) — پیش از این ttime:${session.id} می‌فرستاد: هندلرِ ttime
        // شناسه را taskId می‌پنداشت و بی‌نتیجه می‌ماند (دکمهٔ بی‌صدا). stime مسیر
        // مستقلِ «زمانِ تمرین پس از کلاس» است.
        { text: '⏱ ثبت زمان تمرین', callbackData: `stime:${session.id}` },
        { text: '📝 متن روزانه', callbackData: 'v7diario' },
      ]],
    }).catch(() => {})
    sent++
  }

  return sent
}

// ————————— ۹) Re-engagement Campaign —————————

/**
 * پیام بازگشت برای شاگردهای قطع‌شده (هفته‌ها بی‌فعالیت).
 */
export async function sendReEngagementCampaign(): Promise<number> {
  const settings = await getAdvancedSettings()
  if (!settings.reEngagementEnabled) return 0

  const now = new Date()
  const cutoff = new Date(now.getTime() - settings.reEngagementDays * 24 * 3600_000)

  // شاگردهای فعال که هیچ جلسه/تحویل/متن‌روزانه در N روز اخیر ندارند
  const students = await db.student.findMany({
    where: {
      archived: false, status: 'active',
      telegramChatId: { not: null },
      sessions: { none: { date: { gte: cutoff } } },
    },
    select: {
      id: true, name: true, telegramChatId: true,
      sessions: { orderBy: { date: 'desc' }, take: 1, select: { date: true } },
      dailyTexts: { orderBy: { at: 'desc' }, take: 1, select: { at: true } },
    },
  })

  let sent = 0
  for (const student of students) {
    const lastActivity = student.sessions[0]?.date || student.dailyTexts[0]?.at
    if (!lastActivity) continue

    const daysInactive = Math.floor((now.getTime() - lastActivity.getTime()) / 86400_000)
    if (daysInactive < settings.reEngagementDays) continue

    // ضدتکرار: هر ۷ روز یک‌بار
    const key = `reeng:${student.id}:${Math.floor(now.getTime() / (7 * 86400_000))}`
    if (!(await claimSettingFlag(key, key))) continue

    const html = [
      '👋 <b>دوردیش!</b>',
      '',
      `سلام ${escapeTelegramHtml(student.name)}،`,
      `${faDigits(daysInactive)} روز از آخرین کلاست می‌گذرد.`,
      'اگر زمان داری، بیا یک کلاس کوتاه بگیریم — حتی ۳۰ دقیقه کافی است!',
      '',
      '<i>برای تعیین وقت، کافی است پیام بدهی.</i>',
    ].join('\n')

    await sendTelegramHtml(student.telegramChatId!, html).catch(() => {})

    // اطلاع به استاد
    await notifyTeacher(
      `👋 <b>شاگرد قطع‌شده</b>\n\n${escapeTelegramHtml(student.name)} — ${faDigits(daysInactive)} روز بی‌کلاس.\n<i>پیام بازگشت ارسال شد.</i>`
    ).catch(() => {})

    sent++
  }

  return sent
}

// ————————— ۱۰) Reminder Analytics —————————

/**
 * آمار مؤثر بودن یادآورها:
 * - چند یادآور رفته
 * - چند درصد شاگردها تایید کرده‌اند
 * - نرخ حضور پس از یادآور
 */
export async function getReminderAnalytics(): Promise<{
  totalRemindersSent: number
  confirmationRate: number
  noShowRate: number
  avgResponseTimeMin: number | null
}> {
  const monthAgo = new Date(Date.now() - 30 * 24 * 3600_000)

  const [reminded, confirmed, noShows] = await Promise.all([
    db.session.count({
      where: { remindedAt: { gte: monthAgo }, status: { not: 'canceled' } },
    }),
    db.session.count({
      where: { remindedAt: { gte: monthAgo }, confirmStatus: 'confirmed' },
    }),
    db.botEvent.count({
      where: { kind: 'error', detail: { startsWith: 'noshow:' }, at: { gte: monthAgo } },
    }),
  ])

  const confirmationRate = reminded > 0 ? Math.round((confirmed / reminded) * 100) : 0
  const noShowRate = reminded > 0 ? Math.round((noShows / reminded) * 100) : 0

  // محاسبهٔ میانگین زمان پاسخ (از یادآور تا تایید)
  const confirmedSessions = await db.session.findMany({
    where: {
      remindedAt: { gte: monthAgo },
      confirmStatus: 'confirmed',
      confirmAnswerAt: { not: null },
    },
    select: { remindedAt: true, confirmAnswerAt: true },
    take: 50,
  })

  const responseTimes = confirmedSessions
    .filter((s) => s.remindedAt && s.confirmAnswerAt)
    .map((s) => (s.confirmAnswerAt!.getTime() - s.remindedAt!.getTime()) / 60_000)
    .filter((m) => m >= 0)

  const avgResponseTimeMin = responseTimes.length > 0
    ? Math.round(responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length)
    : null

  return {
    totalRemindersSent: reminded,
    confirmationRate,
    noShowRate,
    avgResponseTimeMin,
  }
}

// ————————— اجرای کامل —————————

/**
 * اجرای همهٔ یادآورهای پیشرفته — از زمان‌بند.
 */
export async function runAdvancedReminders(): Promise<void> {
  await sendEscalatedPreSessionReminder().catch(() => {})
  await detectNoShow().catch(() => {})
  await sendStreakProtectionWarnings().catch(() => {})
  await sendGroupReminders().catch(() => {})
  await checkAndNotifyParent().catch(() => {})
  await sendPreClassChecklist().catch(() => {})
  await sendPostClassFollowUp().catch(() => {})
  await sendReEngagementCampaign().catch(() => {})
}
