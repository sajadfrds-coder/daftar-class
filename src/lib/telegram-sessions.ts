/**
 * ————————————————————————————————————————————————
 *  telegram-sessions — دامنهٔ جلسه‌ها (دور ۶۰ / فاز ۴)
 * ————————————————————————————————————————————————
 *
 *  تایید وقت کلاس (scon/srej/sprop) · زمان جبرانی (mkup) · /clase ·
 *  نظرسنجی پایان جلسه (fb*) · نظرسنجی ثبت‌نام (csr) · غیبت با دلیل ·
 *  notifyTeacher اینجا نبود و در shared نشست (استفادهٔ مشترک).
 *
 *  رفتار ۱:۱ با telegram.ts پیش از برش — فقط جابه‌جایی، بدون تغییر منطق.
 * ————————————————————————————————————————————————
 */
import { db } from '@/lib/db'
import { faDigits, formatJalali, formatJalaliWithWeekday } from '@/lib/jalali'
import { teacherNotifOn, studentNotifOn } from './notif-prefs'
import { logBotEvent } from './bot-stats'
import {
  TelegramUpdate,
  TgKeyboardButton,
  answerCallback,
  backRow,
  deliverPanel,
  editTelegramMessage,
  escapeTelegramHtml,
  getTelegram,
  mainKeyboard,
  sendTelegramHtml,
} from './telegram-core'
import {
  TgActionResult,
  awardXp,
  hhmm,
  isChatAllowedForStudent,
  notifyTeacher,
  setConversation,
  whoIsChat,
} from './telegram-shared'


// ——— تایید وقت کلاس ———

/** دکمه‌های کارتِ تایید وقت */
function sessionConfirmKeyboard(sessionId: string): TgKeyboardButton[][] {
  return [
    [{ text: '✅ تایید می‌کنم', callbackData: `scon:${sessionId}` }],
    [
      { text: '❌ نمی‌تونم بیام', callbackData: `srej:${sessionId}` },
      { text: '🔄 پیشنهاد زمان دیگر', callbackData: `sprop:${sessionId}` },
    ],
  ]
}

/** متن کارت کلاس — مشترک بین ارسال اولیه و ویرایش بعد از پاسخ */
function sessionCardHtml(s: { date: Date; durationMin: number; topics: string }, studentName: string): string {
  return [
    '<b>📅 وقت کلاس اسپانیایی</b>',
    '',
    `شاگرد: <b>${escapeTelegramHtml(studentName)}</b>`,
    `زمان: <b>${escapeTelegramHtml(formatJalaliWithWeekday(s.date))} — ساعت ${hhmm(s.date)}</b>`,
    `مدت: <b>${faDigits(s.durationMin)} دقیقه</b>`,
    `موضوع: ${escapeTelegramHtml(s.topics)}`,
  ].join('\n')
}



/**
 * ارسال درخواست تایید وقت کلاس به تلگرام شاگرد.
 * استاد از پنل وقتِ جلسهٔ آینده را ثبت می‌کند و همین تابع کارت را می‌فرستد؛
 * پاسخ شاگرد (تایید/رد/پیشنهاد) در همان جلسه ثبت و به استاد اطلاع داده می‌شود.
 */
export async function sendSessionConfirmation(sessionId: string): Promise<TgActionResult> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) return { ok: false, errorFa: 'جلسه پیدا نشد' }
  if (!session.student.telegramChatId) {
    return { ok: false, errorFa: 'شناسهٔ تلگرام این شاگرد ثبت نشده — آیدی عددی‌اش را در پروفایلش وارد کن یا کد اتصالش را بفرست' }
  }
  if (new Date(session.date).getTime() < Date.now() - 30 * 60_000) {
    return { ok: false, errorFa: 'این جلسه در گذشته است — فقط جلسات آینده را می‌شود برای تایید فرستاد' }
  }
  // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: اگر «کارت تایید کلاس» را خاموش کرده، نمی‌رود
  if (!studentNotifOn(session.student, 'classConfirm')) {
    return { ok: false, errorFa: 'این شاگرد اعلان تایید وقت کلاس را خاموش کرده است' }
  }
  const html =
    sessionCardHtml(session, session.student.name) +
    '\n\nاگر اوکی هستی «تایید می‌کنم» را بزن تا در پروفایلت ثبت شود 🌻'
  const r = await sendTelegramHtml(session.student.telegramChatId, html, {
    keyboard: sessionConfirmKeyboard(session.id),
  })
  if (!r.ok) return { ok: false, errorFa: r.errorFa }
  await db.session.update({
    where: { id: session.id },
    data: {
      confirmStatus: 'pending',
      confirmSentAt: new Date(),
      confirmMsgId: r.messageId ?? null,
      confirmAnswerAt: null,
      confirmNote: null,
    },
  })
  return { ok: true }
}

/** پاک‌کردن وضعیت تایید (بعد از جابه‌جایی وقت و…) — جلسه دوباره قابل ارسال است */
export async function resetSessionConfirmation(sessionId: string): Promise<void> {
  await db.session
    .update({
      where: { id: sessionId },
      data: { confirmStatus: null, confirmSentAt: null, confirmMsgId: null, confirmAnswerAt: null, confirmNote: null },
    })
    .catch(() => {})
}

/** پاسخ به دکمه‌های کارت تایید (scon / srej / sprop) */
export async function handleSessionCallback(u: TelegramUpdate, action: 'con' | 'rej' | 'prop', sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await deliverPanel(u, 'این کلاس دیگر در دفتر استاد نیست 🤔')
    return
  }
  // ——— امنیت: پاسخ فقط از گفتگوی خودِ شاگرد یا والدِ او پذیرفته می‌شود ———
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    void answerCallback(u, '🔒 این کارت مالِ گفتگوی دیگری است')
    await deliverPanel(u, '🔒 تایید وقت کلاس فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const when = `${escapeTelegramHtml(formatJalaliWithWeekday(session.date))} ساعت ${hhmm(session.date)}`

  if (action === 'con') {
    if (session.confirmStatus === 'confirmed') {
      await deliverPanel(u, 'قبلاً تایید کرده‌ای ✅ منتظر کلاس هستیم!', backRow())
      return
    }
    await db.session.update({
      where: { id: session.id },
      data: { confirmStatus: 'confirmed', confirmAnswerAt: new Date(), confirmNote: null },
    })
    if (session.confirmMsgId) {
      void editTelegramMessage(
        u.chatId,
        session.confirmMsgId,
        sessionCardHtml(session, session.student.name) + '\n\n<b>✅ شاگرد این وقت را تایید کرد.</b>'
      )
    }
    await deliverPanel(u, 'ثبت شد ✅ تا کلاسِ ' + when.split(' ').slice(0, 3).join(' ') + ' منتظرت هستیم. ¡Hasta pronto! 🌻', backRow())
    void notifyTeacher(
      `✅ <b>${escapeTelegramHtml(session.student.name)}</b> کلاس ${when} (${faDigits(session.durationMin)} دقیقه) را تایید کرد.`,
      { event: 'sessionConfirm' }
    )
    return
  }

  if (action === 'rej') {
    // ——— غیبت با دلیل (۲۷): اول دلیل را می‌پرسیم، بعد جلسه را لغو می‌کنیم ———
    setConversation(u.chatId, 'session_absence', session.id)
    await sendTelegramHtml(
      u.chatId,
      'متاسفم که نمی‌توانی بیایی 🙏\nاگر دوست داری دلیلش را بنویس تا برای استاد ثبت شود (یا «بی‌مورد» بفرست).'
    )
    return
  }

  // پیشنهاد زمان دیگر — منتظر متنِ شاگرد می‌مانیم
  setConversation(u.chatId, 'session_propose', session.id)
  await sendTelegramHtml(
    u.chatId,
    'خب 👌 زمان پیشنهادی‌ات را همین‌جا بنویس.\nمثلاً: «جمعه ساعت ۱۷» یا «سه‌شنبه بعداز ۶»'
  )
}

/**
 * دور ۵۴ — تایید زمان جبرانیِ پیشنهادی (دکمهٔ mkup).
 * یادآور هوشمند بعد از غیبت، چند زمان خالی پیشنهاد می‌دهد؛ شاگرد یکی را
 * می‌زند → همین‌جا جلسه به همان زمان منتقل و تایید می‌شود.
 * امنیت: فقط از گفتگوی خودِ شاگرد/والد؛ زمان باید آینده و بدون تقاطع باشد.
 */
export async function handleMakeupConfirm(u: TelegramUpdate, sessionId: string, isoRaw: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await deliverPanel(u, 'این کلاس دیگر در دفتر استاد نیست 🤔', backRow('clase'))
    return
  }
  // ——— امنیت: فقط گفتگوی خودِ شاگرد یا والدِ او ———
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    void answerCallback(u, '🔒 این کارت مالِ گفتگوی دیگری است')
    await deliverPanel(u, '🔒 تایید زمان جبرانی فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const when = new Date(isoRaw)
  if (isNaN(when.getTime())) {
    await deliverPanel(u, 'زمان پیشنهادی نامعتبر است 🤔 از 🏠 خانه دوباره شروع کن.', backRow('clase'))
    return
  }
  if (when.getTime() < Date.now() + 30 * 60_000) {
    await deliverPanel(u, 'این زمان دیگر در دسترس نیست 🙏 از «🔄 زمان دیگر» استفاده کن یا با استاد هماهنگ کن.', backRow('clase'))
    return
  }
  // تقاطع با کلاس دیگری نداشته باشد (هم‌زمانی استاد)
  const conflict = await db.session.findFirst({
    where: {
      id: { not: session.id },
      status: { not: 'canceled' },
      date: { gte: new Date(when.getTime() - 30 * 60_000), lt: new Date(when.getTime() + session.durationMin * 60_000 + 30 * 60_000) },
    },
    select: { id: true },
  })
  if (conflict) {
    await deliverPanel(u, 'این زمانِ جبرانی در تقاطع با کلاس دیگری است 🙏 یکی دیگر از پیشنهادها را بزن.', backRow('clase'))
    return
  }
  const whenStr = `${escapeTelegramHtml(formatJalaliWithWeekday(when))} ساعت ${hhmm(when)}`
  await db.session.update({
    where: { id: session.id },
    data: {
      date: when,
      status: 'held',
      confirmStatus: 'confirmed',
      confirmAnswerAt: new Date(),
      confirmNote: `Makeup confirmed from proposal`,
    },
  }).catch(() => {})
  await deliverPanel(u, `عالیه ✅ کلاس جبرانی به <b>${whenStr}</b> منتقل و تایید شد.\nتا آن موقع منتظرت هستیم! 🌻`, backRow('clase'))
  void notifyTeacher(
    `🔄 <b>${escapeTelegramHtml(session.student.name)}</b> زمان جبرانی را تایید کرد: <b>${whenStr}</b> (${faDigits(session.durationMin)} دقیقه).`,
    { event: 'sessionConfirm' }
  ).catch(() => {})
  void logBotEvent({ kind: 'info', title: `زمان جبرانی تایید شد: ${session.student.name}`, studentId: session.studentId, detail: `Session ${sessionId} → ${when.toISOString()}` })
}

/** متنِ پیشنهاد زمان شاگرد → ثبت + اطلاع به استاد */
export async function handleSessionProposeText(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await deliverPanel(u, 'این کلاس دیگر در دفتر استاد نیست 🤔')
    return
  }
  // ——— امنیت: پیشنهاد فقط از گفتگوی خودِ شاگرد یا والدِ او پذیرفته می‌شود ———
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    await sendTelegramHtml(u.chatId, '🔒 پیشنهاد وقت کلاس فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
    return
  }
  const note = u.text.slice(0, 300)
  await db.session.update({
    where: { id: session.id },
    data: { confirmStatus: 'resched', confirmAnswerAt: new Date(), confirmNote: note },
  })
  void notifyTeacher(
    `🔄 <b>${escapeTelegramHtml(session.student.name)}</b> برای کلاس ${escapeTelegramHtml(formatJalaliWithWeekday(session.date))} ساعت ${hhmm(session.date)} پیشنهاد داد:\n«${escapeTelegramHtml(note)}»`,
    { event: 'sessionConfirm' }
  )
  await deliverPanel(u, 'ثبت شد ✅ پیشنهادت به استاد رفت — تا هماهنگ کند کمی صبر کن.', backRow())
}

// ——— دستور /clase — کلاس بعدی + تایید ———

export async function handleClaseCommand(u: TelegramUpdate): Promise<void> {
  const who = await whoIsChat(u.chatId)
  if (!who) {
    // اینجا فقط استاد/چنل می‌رسد — غریبه‌ها در گیتِ ورود جواب گرفته‌اند
    await deliverPanel(u, 'این بخش برای شاگردها و والدینِ کلاس است 🙏')
    return
  }
  const kids = who.role === 'student' ? [{ id: who.id, name: who.name }] : who.kids
  const blocks: string[] = []
  let pendingId: string | null = null
  for (const kid of kids) {
    const next = await db.session.findFirst({
      where: { studentId: kid.id, date: { gte: new Date() }, status: { not: 'canceled' } },
      orderBy: { date: 'asc' },
    })
    if (!next) {
      blocks.push(`<b>📅 کلاس بعدیِ ${escapeTelegramHtml(kid.name)}</b>\nهنوز ثبت نشده — به‌محض ثبت، همین‌جا خبرت می‌کنم.`)
      continue
    }
    if (next.confirmStatus === 'pending') pendingId = next.id
    const statusLine =
      next.confirmStatus === 'confirmed'
        ? '\n✅ این وقت را تایید کرده‌ای'
        : next.confirmStatus === 'pending'
          ? '\n⏳ منتظر تاییدِ تو هستم — دکمهٔ پایین را بزن'
          : next.confirmStatus === 'resched'
            ? `\n🔄 پیشنهادت ثبت شد: «${escapeTelegramHtml(next.confirmNote || '')}»`
            : next.confirmStatus === 'rejected'
              ? '\n❌ گفته‌ای نمی‌توانی بیایی'
              : ''
    blocks.push(
      [
        `<b>📅 کلاس بعدیِ ${escapeTelegramHtml(kid.name)}</b>`,
        `زمان: <b>${escapeTelegramHtml(formatJalaliWithWeekday(next.date))} — ساعت ${hhmm(next.date)}</b>`,
        `مدت: ${faDigits(next.durationMin)} دقیقه`,
        `موضوع: ${escapeTelegramHtml(next.topics)}`,
        statusLine,
      ]
        .filter((x) => x !== undefined && x !== '')
        .join('\n')
    )
  }
  // فاز پنل‌ها: همهٔ بچه‌ها در یک کارت + در همان پیام ویرایش
  const keyboard = pendingId ? sessionConfirmKeyboard(pendingId) : backRow()
  await deliverPanel(u, blocks.join('\n\n'), keyboard)
}

// ——— نظرسنجی پایان جلسه (۳۱) ———

function surveyKeyboard(sessionId: string): TgKeyboardButton[][] {
  return [
    [
      { text: '😠 بد', callbackData: `fb1:${sessionId}` },
      { text: '😐 متوسط', callbackData: `fb3:${sessionId}` },
    ],
    [
      { text: '😊 خوب', callbackData: `fb4:${sessionId}` },
      { text: '😍 عالی', callbackData: `fb5:${sessionId}` },
    ],
    [{ text: '💬 فقط نظر می‌نویسم', callbackData: `fbq:${sessionId}` }],
  ]
}

/** ارسال کارت نظرسنجی پایان جلسه به شاگرد (۳۱) — بعد از ثبت جلسهٔ برگزارشده */
export async function sendSessionSurvey(sessionId: string): Promise<TgActionResult> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true, feedback: true } })
  if (!session) return { ok: false, errorFa: 'جلسه پیدا نشد' }
  if (session.feedback) return { ok: false, errorFa: 'این جلسه قبلاً نظرسنجی شده است' }
  if (!session.student.telegramChatId) return { ok: false, errorFa: 'شناسهٔ تلگرام این شاگرد ثبت نشده است' }
  // نسخهٔ ۳۲ — ماتریس اعلان شاگرد: اگر «نظرسنجی» را خاموش کرده، کارت نمی‌رود
  // (پاسخ از پنل وب همچنان ثبت‌شدنی است)
  if (!studentNotifOn(session.student, 'surveys')) return { ok: false, errorFa: 'این شاگرد اعلان نظرسنجی را خاموش کرده است' }
  const r = await sendTelegramHtml(
    session.student.telegramChatId,
    [
      '🌟 <b>کلاس امروز چطور بود؟</b>',
      '',
      `موضوع: ${escapeTelegramHtml(session.topics.slice(0, 120))}`,
      'نظرت را بزن — به استاد می‌رسد و کلاس‌ها بهتر می‌شوند.',
    ].join('\n'),
    { keyboard: surveyKeyboard(session.id) }
  )
  return r.ok ? { ok: true } : { ok: false, errorFa: r.errorFa }
}

export async function handleSurveyRating(u: TelegramUpdate, stars: number, sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این جلسه دیگر موجود نیست 🤔')
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    void answerCallback(u, '🔒 فقط از گفتگوی خودِ شاگرد')
    return
  }
  await db.sessionFeedback.upsert({
    where: { sessionId },
    update: { rating: stars },
    create: { sessionId, rating: stars },
  })
  const label = stars === 1 ? 'ثبت شد' : `ثبت شد: ${'⭐'.repeat(Math.min(stars, 5))}`
  await sendTelegramHtml(u.chatId, `${label} ✅ ممنون!\nاگر یک نظر کوتاه هم داری، همین‌جا بنویس (اختیاری).`)
  setConversation(u.chatId, 'session_feedback', sessionId)
  void awardXp(session.studentId, 3).catch(() => {})
  void notifyTeacher(`⭐ <b>${escapeTelegramHtml(session.student.name)}</b> به کلاس «${escapeTelegramHtml(session.topics.slice(0, 60))}» از ۵ نمرهٔ <b>${faDigits(stars)}</b> داد.`, { event: 'surveys' })
  void logBotEvent({ kind: 'survey', title: `نظرسنجی: ${session.student.name} — ${stars}/۵`, studentId: session.studentId })
}

export async function handleSurveyCommentText(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) return
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) return
  const comment = u.text.slice(0, 400)
  await db.sessionFeedback.upsert({
    where: { sessionId },
    update: { comment },
    create: { sessionId, rating: 5, comment },
  })
  await sendTelegramHtml(u.chatId, 'نظرت ثبت شد ✅ ممنون که کمک می‌کنی کلاس بهتر شود 🌻', { keyboard: mainKeyboard() })
  void notifyTeacher(`💬 نظر <b>${escapeTelegramHtml(session.student.name)}</b> دربارهٔ کلاس «${escapeTelegramHtml(session.topics.slice(0, 60))}»:\n«${escapeTelegramHtml(comment)}»`, { event: 'surveys' })
}

// ——— نظرسنجی ثبت‌نام دوره (دور ۴۱) ———

function courseSurveyKeyboard(surveyId: string): TgKeyboardButton[][] {
  return [
    [
      { text: '😐 ۱', callbackData: `csr:1:${surveyId}` },
      { text: '🙂 ۲', callbackData: `csr:2:${surveyId}` },
      { text: '😊 ۳', callbackData: `csr:3:${surveyId}` },
      { text: '😄 ۴', callbackData: `csr:4:${surveyId}` },
      { text: '😍 ۵', callbackData: `csr:5:${surveyId}` },
    ],
  ]
}

/** ارسال کارت نظرسنجی ثبت‌نام به شاگرد — از course-survey.ts صدا زده می‌شود */
export async function sendCourseSurveyCard(
  surveyId: string,
  studentName: string,
  chatId: string,
  refTitle: string
): Promise<{ ok: boolean; reason?: string }> {
  const r = await sendTelegramHtml(
    chatId,
    [
      '🌟 <b>نظرسنجی ثبت‌نام</b>',
      '',
      `ثبت‌نامت در «<b>${escapeTelegramHtml(refTitle)}</b>» انجام شد 🎉`,
      'تجربه‌ات از ثبت‌نام و شروع دوره چطور بود؟ از ۱ تا ۵ امتیاز بده — به استاد می‌رسد و ثبت‌نام‌ها بهتر می‌شوند.',
    ].join('\n'),
    { keyboard: courseSurveyKeyboard(surveyId) }
  )
  void studentName
  return r.ok ? { ok: true } : { ok: false, reason: r.errorFa || r.error }
}

/** شاگرد امتیازش را داد → ثبت + دعوت به نظر کوتاه + خبر به استاد */
export async function handleCourseSurveyRating(u: TelegramUpdate, stars: number, surveyId: string): Promise<void> {
  const survey = await db.courseSurvey.findUnique({ where: { id: surveyId }, include: { student: true } })
  if (!survey || !survey.student) {
    void answerCallback(u, 'این نظرسنجی دیگر موجود نیست')
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, survey.student))) {
    void answerCallback(u, '🔒 فقط از گفتگوی خودِ شاگرد')
    return
  }
  void answerCallback(u)
  const { saveCourseSurveyRating } = await import('./course-survey')
  await saveCourseSurveyRating(surveyId, stars)
  const label = stars === 1 ? 'ثبت شد' : `ثبت شد: ${'⭐'.repeat(Math.min(stars, 5))}`
  await sendTelegramHtml(u.chatId, `${label} ✅ ممنون!\nاگر یک نظر کوتاه هم داری، همین‌جا بنویس (اختیاری).`)
  setConversation(u.chatId, 'course_survey', surveyId)
  void awardXp(survey.studentId, 3).catch(() => {})
  void notifyTeacher(
    `🌟 <b>${escapeTelegramHtml(survey.student.name)}</b> به ثبت‌نام «${escapeTelegramHtml(survey.refTitle || 'دوره')}» از ۵ امتیاز <b>${faDigits(stars)}</b> داد.`,
    { event: 'surveys' }
  )
  void logBotEvent({ kind: 'survey', title: `نظرسنجی ثبت‌نام: ${survey.student.name} — ${stars}/۵`, studentId: survey.studentId })
}

/** نظر متنی نظرسنجی ثبت‌نام */
export async function handleCourseSurveyCommentText(u: TelegramUpdate, surveyId: string): Promise<void> {
  const survey = await db.courseSurvey.findUnique({ where: { id: surveyId }, include: { student: true } })
  if (!survey || !survey.student) return
  if (!(await isChatAllowedForStudent(u.chatId, survey.student))) return
  const comment = u.text.slice(0, 400)
  const { saveCourseSurveyComment } = await import('./course-survey')
  await saveCourseSurveyComment(surveyId, comment)
  await sendTelegramHtml(u.chatId, 'نظرت ثبت شد ✅ ممنون که کمک می‌کنی ثبت‌نام‌ها بهتر شود 🌻', { keyboard: mainKeyboard() })
  void notifyTeacher(
    `💬 نظر <b>${escapeTelegramHtml(survey.student.name)}</b> دربارهٔ ثبت‌نام «${escapeTelegramHtml(survey.refTitle || 'دوره')}»:\n«${escapeTelegramHtml(comment)}»`,
    { event: 'surveys' }
  )
}

/** گزارش نظرسنجی‌های ثبت‌نام — فقط استاد (دکمه csmenu در منوی استاد) */
export async function handleCourseSurveyReport(u: TelegramUpdate): Promise<void> {
  const t = await getTelegram()
  if (!(t?.teacherChatId && u.chatId === t.teacherChatId)) {
    void answerCallback(u, '🔒 فقط استاد')
    return
  }
  void answerCallback(u, 'در حال بارگذاری…')
  const { courseSurveyReport } = await import('./course-survey')
  const rep = await courseSurveyReport()
  const lines: string[] = [
    '🌟 <b>نظرسنجی‌های ثبت‌نام</b>',
    '',
    `کل: <b>${faDigits(rep.stats.total)}</b> · پاسخ‌داده: <b>${faDigits(rep.stats.answered)}</b> · در انتظار: <b>${faDigits(rep.stats.pending)}</b>`,
    rep.stats.avgRating != null ? `میانگین امتیاز: <b>${faDigits(rep.stats.avgRating)} از ۵</b>` : 'هنوز امتیازی ثبت نشده',
    '',
  ]
  if (rep.items.length === 0) {
    lines.push('هنوز نظرسنجی ثبت‌نامی نرسیده — با ثبت‌نام شاگرد در گروه یا ساخت پکیج، خودکار می‌رود 🌻')
  } else {
    lines.push('تازه‌ترین‌ها:')
    for (const it of rep.items.slice(0, 10)) {
      const stars = it.rating ? '⭐'.repeat(it.rating) : '—'
      lines.push(
        `• <b>${escapeTelegramHtml(it.studentName)}</b> — «${escapeTelegramHtml(it.refTitle || 'دوره')}» ${stars}${it.comment ? `\n  «${escapeTelegramHtml(it.comment.slice(0, 120))}»` : ''}`
      )
    }
  }
  await deliverPanel(u, lines.join('\n'), [[{ text: '🏠 خانه', callbackData: 'mn:thome' }]])
}

// ——— غیبت با دلیل (۲۷) ———

export async function handleAbsenceText(u: TelegramUpdate, sessionId: string): Promise<void> {
  const session = await db.session.findUnique({ where: { id: sessionId }, include: { student: true } })
  if (!session) {
    await sendTelegramHtml(u.chatId, 'این کلاس دیگر در دفتر استاد نیست 🤔', { keyboard: mainKeyboard() })
    return
  }
  if (!(await isChatAllowedForStudent(u.chatId, session.student))) {
    await sendTelegramHtml(u.chatId, '🔒 اعلام غیبت فقط از گفتگوی خودِ شاگرد.')
    return
  }
  const note = u.text.trim() === 'بی‌مورد' ? '' : u.text.slice(0, 300)
  await db.session.update({
    where: { id: sessionId },
    data: { confirmStatus: 'rejected', confirmAnswerAt: new Date(), confirmNote: note || null, status: 'canceled' },
  })
  if (session.confirmMsgId) {
    void editTelegramMessage(
      u.chatId,
      session.confirmMsgId,
      sessionCardHtml(session, session.student.name) + (note ? `\n\n<b>❌ غیبت با دلیل: «${escapeTelegramHtml(note)}»</b>` : '\n\n<b>❌ شاگرد غیبت را اعلام کرد — جلسه لغو شد.</b>')
    )
  }
  await sendTelegramHtml(
    u.chatId,
    'ثبت شد که نمی‌توانی بیایی 🙏 جلسه در دفتر استاد «لغو» شد.\nبرای وقت جبرانی، 📅 کلاس‌ها را باز کن و «پیشنهاد زمان دیگر» را انتخاب کن.',
    { keyboard: mainKeyboard() }
  )
  void notifyTeacher(
    `❌ <b>${escapeTelegramHtml(session.student.name)}</b> کلاس ${escapeTelegramHtml(formatJalaliWithWeekday(session.date))} ساعت ${hhmm(session.date)} را <b>لغو</b> کرد${note ? ` — دلیل: «${escapeTelegramHtml(note)}»` : ''}`,
    { event: 'absence' }
  )
  void logBotEvent({ kind: 'info', title: `غیبت: ${session.student.name} — ${formatJalali(session.date)}`, studentId: session.studentId })
}
