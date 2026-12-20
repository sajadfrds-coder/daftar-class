import { db } from '@/lib/db'
import { getTelegram, isOwnerChat, sendTelegramHtml, deliverPanel, answerCallback, escapeTelegramHtml } from '@/lib/telegram'
import type { TelegramUpdate, TgKeyboardButton } from '@/lib/telegram'
import {
  TICKET_SUBJECTS,
  TICKET_URGENCY,
  TICKET_IMPORTANCE,
  createTicket,
  notifyTeacherNewTicket,
  ticketStats,
  ticketCardHtml,
  replyTicket,
  closeTicket,
  subjectFa,
  urgencyFa,
  importanceFa,
  PRIORITY_FA,
  TICKET_STATUS_FA,
  faCount,
  type TicketSubject,
  type TicketUrgency,
  type TicketImportance,
  type TicketPriority,
} from '@/lib/tickets'
import { studentNotifOn, STUDENT_NOTIF_DEFS, studentNotifPrefs, setStudentNotifPref } from '@/lib/notif-prefs'
import { formatJalali } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  نسخهٔ ۳۲ — جریان تیکت در ربات (این ماژول فقط lazy از telegram.ts صدا می‌شود
 *  تا چرخهٔ import نشود) + صفحهٔ اعلان‌های شخصی شاگرد + مدیریت تیکت استاد.
 * ————————————————————————————————————————————————
 */

// ————————— جریان ثبت تیکت توسط شاگرد —————————

interface TicketDraft {
  subject?: TicketSubject
  urgency?: TicketUrgency
  importance?: TicketImportance
  /** دور ۵۴ — زمان آخرین گام؛ پیش‌نویس‌های نیمه‌کاره بیش از ۳۰ دقیقه دور ریخته می‌شوند */
  at?: number
}
const ticketDrafts = new Map<string, TicketDraft>()
const TICKET_DRAFT_TTL_MS = 30 * 60_000

function draftOf(chatId: string): TicketDraft {
  let d = ticketDrafts.get(chatId)
  if (!d) {
    d = { at: Date.now() }
    ticketDrafts.set(chatId, d)
  }
  d.at = Date.now()
  // هرسِ نیمه‌کاره‌ها — پیش از این نقشه برای همیشه رشد می‌کرد (حافظه)
  if (ticketDrafts.size > 50) {
    const cutoff = Date.now() - TICKET_DRAFT_TTL_MS
    for (const [k, v] of ticketDrafts) if ((v.at || 0) < cutoff) ticketDrafts.delete(k)
  }
  return d
}

function cancelRow(): TgKeyboardButton[][] {
  return [[{ text: '❌ انصراف', callbackData: 'tick:x' }]]
}

/** شروع ثبت تیکت — دکمهٔ «🎫 ثبت تیکت» در تنظیمات شاگرد (tick:new) */
export async function ticketStart(u: TelegramUpdate): Promise<void> {
  const who = await db.student.findFirst({
    where: { telegramChatId: u.chatId, archived: false },
    select: { id: true },
  })
  if (!who) {
    void answerCallback(u, '🔒 تیکت برای شاگردهای کلاس فعال است')
    return
  }
  ticketDrafts.delete(u.chatId)
  await deliverPanel(
    u,
    [
      '🎫 <b>ثبت تیکت</b>',
      '',
      'گام ۱ از ۴ — <b>موضوع</b> تیکتت چیست؟',
    ].join('\n'),
    [
      ...TICKET_SUBJECTS.slice(0, 4).map((s) => [{ text: `${s.emoji} ${s.label}`, callbackData: `tks:${s.key}` }]),
      ...chunk2(
        TICKET_SUBJECTS.slice(4).map((s) => ({ text: `${s.emoji} ${s.label}`, callbackData: `tks:${s.key}` }))
      ),
      [{ text: '❌ انصراف', callbackData: 'tick:x' }],
    ]
  )
}

function chunk2<T>(arr: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += 2) out.push(arr.slice(i, i + 2))
  return out
}

export async function ticketPickSubject(u: TelegramUpdate, key: string): Promise<void> {
  if (!TICKET_SUBJECTS.some((s) => s.key === key)) {
    void answerCallback(u, 'موضوع نامعتبر')
    return
  }
  void answerCallback(u)
  const d = draftOf(u.chatId)
  d.subject = key as TicketSubject
  await deliverPanel(
    u,
    [
      '🎫 <b>ثبت تیکت</b>',
      `موضوع: <b>${subjectFa(key)}</b>`,
      '',
      'گام ۲ — <b>فوریت</b>: تا کی پاسخ/رسیدگی می‌خواهی؟',
    ].join('\n'),
    [
      ...TICKET_URGENCY.map((x) => [{ text: x.label, callbackData: `tku:${x.key}` }]),
      [{ text: '❌ انصراف', callbackData: 'tick:x' }],
    ]
  )
}

export async function ticketPickUrgency(u: TelegramUpdate, key: string): Promise<void> {
  if (!TICKET_URGENCY.some((s) => s.key === key)) {
    void answerCallback(u, 'فوریت نامعتبر')
    return
  }
  void answerCallback(u)
  const d = draftOf(u.chatId)
  d.urgency = key as TicketUrgency
  await deliverPanel(
    u,
    [
      '🎫 <b>ثبت تیکت</b>',
      `موضوع: <b>${subjectFa(d.subject || 'other')}</b> · فوریت: <b>${urgencyFa(key)}</b>`,
      '',
      'گام ۳ — <b>اهمیت</b>: این موضوع چقدر برای پیشرفتت مهم است؟',
    ].join('\n'),
    [
      ...TICKET_IMPORTANCE.map((x) => [{ text: x.label, callbackData: `ticki:${x.key}` }]),
      [{ text: '❌ انصراف', callbackData: 'tick:x' }],
    ]
  )
}

export async function ticketPickImportance(u: TelegramUpdate, key: string): Promise<void> {
  if (!TICKET_IMPORTANCE.some((s) => s.key === key)) {
    void answerCallback(u, 'اهمیت نامعتبر')
    return
  }
  void answerCallback(u)
  const d = draftOf(u.chatId)
  d.importance = key as TicketImportance
  await deliverPanel(
    u,
    [
      '🎫 <b>ثبت تیکت</b> — گام ۴',
      `موضوع: <b>${subjectFa(d.subject || 'other')}</b>`,
      `ماتریس: فوریت «${urgencyFa(d.urgency || 'normal')}» × اهمیت «${importanceFa(key)}»`,
      '',
      'حالا <b>متن تیکت</b> را بنویس و بفرست — جزئیات کامل کمک می‌کند سریع‌تر حل شود.',
    ].join('\n'),
    cancelRow()
  )
  // منتظر متن تیکت — conversation kind «ticket» در telegram.ts اداره می‌شود
  const { setConversation } = await import('@/lib/telegram')
  setConversation(u.chatId, 'ticket', '')
}

/** متن تیکت رسید → ثبت نهایی + اعلام استاد (با ماتریس اعلان استاد) */
export async function handleTicketText(u: TelegramUpdate): Promise<void> {
  const text = (u.text || '').trim()
  if (!text) return
  const s = await db.student.findFirst({
    where: { telegramChatId: u.chatId, archived: false },
    select: { id: true, name: true },
  })
  if (!s) {
    await sendTelegramHtml(u.chatId, '🔒 تیکت برای شاگردهای کلاس فعال است.')
    return
  }
  const d = ticketDrafts.get(u.chatId) || {}
  ticketDrafts.delete(u.chatId)
  const t = await createTicket({
    studentId: s.id,
    chatId: u.chatId,
    name: s.name,
    subject: (d.subject || 'other') as TicketSubject,
    urgency: (d.urgency || 'normal') as TicketUrgency,
    importance: (d.importance || 'medium') as TicketImportance,
    message: text.slice(0, 4000),
  })
  await notifyTeacherNewTicket(t).catch(() => {})
  const shortId = t.id.slice(-6)
  await sendTelegramHtml(
    u.chatId,
    [
      `🎫 تیکتت ثبت شد — شماره: <code>${shortId}</code>`,
      `اولویت: <b>${PRIORITY_FA[t.priority as TicketPriority]}</b>`,
      '',
      'به استاد اعلام شد؛ جواب که داد همین‌جا خبرت می‌آید 🌻',
    ].join('\n')
  )
  await db.botEvent
    .create({
      data: { kind: 'info', chatId: u.chatId, studentId: s.id, title: `تیکت جدید ${shortId} (${t.priority})` },
    })
    .catch(() => {})
}

/** انصراف */
export async function ticketCancel(u: TelegramUpdate): Promise<void> {
  void answerCallback(u, 'انصراف ثبت شد')
  ticketDrafts.delete(u.chatId)
  const { dropConversation } = await import('@/lib/telegram')
  dropConversation(u.chatId)
  await deliverPanel(u, 'ثبت تیکت لغو شد 🙏')
}

// ————————— مدیریت تیکت برای استاد —————————

const FILTERS = [
  { key: 'open', label: '🔵 باز' },
  { key: 'answered', label: '🟣 پاسخ‌داده' },
  { key: 'p1', label: '🔴 فوری' },
  { key: 'closed', label: '✅ بسته' },
] as const

async function isTeacherChat(chatId: string): Promise<boolean> {
  // دور ۵۴ — مالکِ کد-قفل: بدون وابستگی به DB همیشه استاد است
  if (isOwnerChat(chatId)) return true
  const t = await getTelegram()
  return Boolean(t?.teacherChatId && chatId === t.teacherChatId)
}

export async function ticketsScreen(u: TelegramUpdate, filter: string): Promise<void> {
  if (!(await isTeacherChat(u.chatId))) {
    void answerCallback(u, '🔒 فقط استاد')
    return
  }
  void answerCallback(u, 'در حال بارگذاری…')
  const where =
    filter === 'p1'
      ? { status: { in: ['open', 'answered'] }, priority: 'P1' }
      : filter === 'closed'
        ? { status: 'closed' }
        : { status: filter || 'open' }
  const [items, st] = await Promise.all([
    db.ticket.findMany({ where, orderBy: [{ priority: 'asc' }, { lastActivityAt: 'desc' }], take: 8 }),
    ticketStats(),
  ])
  const lines: string[] = [
    '🎫 <b>تیکت‌ها</b>',
    '',
    `باز: <b>${faCount(st.open)}</b> · پاسخ‌داده: <b>${faCount(st.answered)}</b> · بسته: <b>${faCount(st.closed)}</b> · فوری P1: <b>${faCount(st.p1)}</b>`,
    '',
  ]
  if (items.length === 0) {
    lines.push('هیچ تیکتی در این وضعیت نیست 🌻')
  } else {
    for (const t of items) {
      const pr = PRIORITY_FA[t.priority as TicketPriority] || t.priority
      lines.push(
        `• ${pr} — <b>${escapeTelegramHtml(t.name || 'ناشناس')}</b> · ${subjectFa(t.subject)}\n  <code>${t.id.slice(-6)}</code> · ${TICKET_STATUS_FA[t.status] || t.status} · ${formatJalali(t.lastActivityAt)}`
      )
    }
    lines.push('', 'برای جزئیات/پاسخ، دکمهٔ تیکت را بزن 👇')
  }
  const kb: TgKeyboardButton[][] = items.map((t) => [
    { text: `${PRIORITY_FA[t.priority as TicketPriority]?.slice(0, 2) || '•'} ${t.name || 'ناشناس'} · ${t.id.slice(-6)}`, callbackData: `tick:view:${t.id}` },
  ])
  kb.push(FILTERS.map((f) => ({ text: f.label, callbackData: `tick:go:${f.key}` })))
  kb.push([{ text: '🏠 خانه', callbackData: 'mn:thome' }])
  await deliverPanel(u, lines.join('\n'), kb)
}

export async function ticketView(u: TelegramUpdate, id: string): Promise<void> {
  if (!(await isTeacherChat(u.chatId))) {
    void answerCallback(u, '🔒 فقط استاد')
    return
  }
  // آپدیت بزرگ — انصراف از پاسخ، گفتگوی مسلح را می‌بندد (قبلاً متنِ بعدیِ استاد
  // بی‌صدا به‌عنوان پاسخ تیکت می‌رفت)
  const { dropConversation } = await import('@/lib/telegram')
  dropConversation(u.chatId)
  const t = await db.ticket.findUnique({ where: { id } })
  if (!t) {
    // دور ۵۴ — پاسخِ callback حتی در مسیر خطا (ساعت‌شنی تلگرام تا تایم‌اوت می‌چرخید)
    void answerCallback(u)
    await deliverPanel(u, 'این تیکت دیگر موجود نیست 🤔')
    return
  }
  void answerCallback(u)
  const kb: TgKeyboardButton[][] = []
  if (t.status !== 'closed') {
    kb.push([{ text: '💬 پاسخ به شاگرد', callbackData: `tick:reply:${t.id}` }])
    kb.push([{ text: '✅ بستن تیکت', callbackData: `tick:close:${t.id}` }])
  }
  kb.push([{ text: '🎫 همهٔ تیکت‌ها', callbackData: `tick:go:${t.status === 'closed' ? 'closed' : 'open'}` }, { text: '🏠 خانه', callbackData: 'mn:thome' }])
  await deliverPanel(u, ticketCardHtml(t), kb)
}

export async function ticketReplyPrompt(u: TelegramUpdate, id: string): Promise<void> {
  if (!(await isTeacherChat(u.chatId))) {
    void answerCallback(u, '🔒 فقط استاد')
    return
  }
  const t = await db.ticket.findUnique({ where: { id } })
  if (!t || t.status === 'closed') {
    // دور ۵۴ — پاسخِ callback حتی در مسیر خطا
    void answerCallback(u)
    await deliverPanel(u, 'این تیکت بسته/ناموجود است.')
    return
  }
  void answerCallback(u)
  await deliverPanel(
    u,
    [
      '💬 <b>پاسخ به تیکت</b>',
      `<code>${t.id.slice(-6)}</code> از <b>${escapeTelegramHtml(t.name || 'ناشناس')}</b>`,
      '',
      'متن پاسخ را بنویس و بفرست — مستقیم به شاگرد در تلگرامش می‌رسد.',
    ].join('\n'),
    [
      [{ text: '❌ انصراف', callbackData: `tick:view:${t.id}` }],
    ]
  )
  const { setConversation } = await import('@/lib/telegram')
  setConversation(u.chatId, 'ticket_reply', t.id)
}

export async function handleTicketReplyText(u: TelegramUpdate, ticketId: string): Promise<void> {
  const text = (u.text || '').trim()
  if (!text) return
  if (!(await isTeacherChat(u.chatId))) return
  const r = await replyTicket(ticketId, text.slice(0, 2000))
  if (!r.ok) {
    await sendTelegramHtml(u.chatId, r.errorFa || 'تیکت پیدا نشد 🤔')
    return
  }
  const t = await db.ticket.findUnique({ where: { id: ticketId } })
  // آپدیت بزرگ — استاد دیگر دروغِ «تحویل شد» نمی‌شنود؛ شکستِ ارسال صادقانه گزارش می‌شود
  await sendTelegramHtml(
    u.chatId,
    r.delivered
      ? '✅ پاسخ رفت و به شاگرد در تلگرامش تحویل شد.'
      : '⚠️ پاسخ ثبت شد ولی ارسال تلگرامی ناموفق بود — دوباره تلاش کن یا از پنل وب پیگیری کن.'
  )
  if (t) await deliverPanel(u, ticketCardHtml(t), [[{ text: '🎫 تیکت‌ها', callbackData: 'tick:go:answered' }, { text: '🏠 خانه', callbackData: 'mn:thome' }]])
}

export async function ticketClose(u: TelegramUpdate, id: string): Promise<void> {
  if (!(await isTeacherChat(u.chatId))) {
    void answerCallback(u, '🔒 فقط استاد')
    return
  }
  // آپدیت بزرگ — اطلاعِ بسته‌شدن حالا داخلِ closeTicket است (وب هم خبر می‌دهد + ماتریس شاگرد)؛
  // اینجا دوباره خبر نمی‌دهیم تا اعلان دوباره‌گانی حذف شود
  const r = await closeTicket(id)
  void answerCallback(u, r.ok ? 'بسته شد' : 'پیدا نشد')
  await ticketsScreen(u, 'closed')
}

// ————————— اعلان‌های شخصی شاگرد (ماتریس) —————————

/** محتوای صفحهٔ «🔔 اعلان‌های من» — هر شاگرد برای هر فعالیت روشن/خاموش می‌کند */
export async function studentNotifsScreen(u: TelegramUpdate): Promise<{ html: string; keyboard: TgKeyboardButton[][] }> {
  const s = await db.student.findFirst({
    where: { telegramChatId: u.chatId, archived: false },
    select: { id: true, name: true, notifPrefs: true },
  })
  if (!s) {
    return { html: '🔒 این صفحه فقط برای شاگردهای کلاس فعال است.', keyboard: [[{ text: '🏠 خانه', callbackData: 'mn:home' }]] }
  }
  const prefs = studentNotifPrefs(s.notifPrefs)
  const rows: TgKeyboardButton[][] = STUDENT_NOTIF_DEFS.map((d) => [
    { text: `${prefs[d.key] ? '✅' : '⚪'} ${d.label}`, callbackData: `np:${d.key}` },
  ])
  rows.push([{ text: '✅ همه روشن', callbackData: 'npall:on' }, { text: '⚪ همه خاموش', callbackData: 'npall:off' }])
  rows.push([{ text: '🔙 بازگشت', callbackData: 'mn:settings' }, { text: '🏠 خانه', callbackData: 'mn:home' }])
  return {
    html: [
      '🔔 <b>اعلان‌های من</b>',
      '',
      'برای هر فعالیتِ تعیین‌شدهٔ استاد، خودت انتخاب کن اعلان بگیری یا نه:',
      '✅ = اعلان می‌آید · ⚪ = خاموش',
    ].join('\n'),
    keyboard: rows,
  }
}

/** رندر و تحویل صفحهٔ اعلان‌های شاگرد (مثلاً از روتِ منو) */
export async function studentNotifScreen(u: TelegramUpdate): Promise<void> {
  // دور ۵۴ — چرخشِ «در حال بارگذاری» بسته شود؛ بدون این، هر ضربه تا تایم‌اوت تلگرام ساعت‌شنی می‌چرخید (شاهدِ «دکمه کار نمی‌کند»)
  if (u.isCallback) void answerCallback(u)
  const scr = await studentNotifsScreen(u)
  await deliverPanel(u, scr.html, scr.keyboard)
}

export async function handleStudentNotifToggle(u: TelegramUpdate, key: string): Promise<void> {
  const s = await db.student.findFirst({
    where: { telegramChatId: u.chatId, archived: false },
    select: { id: true, notifPrefs: true },
  })
  if (!s) {
    void answerCallback(u, '🔒 فقط برای شاگردها')
    return
  }
  const prefs = studentNotifPrefs(s.notifPrefs)
  const next = !(prefs as Record<string, boolean>)[key]
  await setStudentNotifPref(s.id, key as never, next)
  void answerCallback(u, next ? 'روشن شد ✅' : 'خاموش شد ⚪')
  await studentNotifScreen(u)
}

export async function handleStudentNotifAll(u: TelegramUpdate, on: boolean): Promise<void> {
  const s = await db.student.findFirst({
    where: { telegramChatId: u.chatId, archived: false },
    select: { id: true },
  })
  if (!s) {
    void answerCallback(u, '🔒 فقط برای شاگردها')
    return
  }
  const prefs: Record<string, boolean> = {}
  for (const d of STUDENT_NOTIF_DEFS) prefs[d.key] = on
  await db.student.update({ where: { id: s.id }, data: { notifPrefs: JSON.stringify(prefs) } })
  void answerCallback(u, on ? 'همه روشن شد ✅' : 'همه خاموش شد ⚪')
  await studentNotifScreen(u)
}

/** آیا این شاگرد اعلانِ این فعالیت را می‌خواهد؟ (برای جاهای دیگر) */
export { studentNotifOn }

// ————————— ماتریس اعلان استاد —————————

/** تغییر یک رویداد در ماتریس اعلان استاد (tn:<key>) و بازرندر صفحه */
export async function handleTeacherNotifToggle(u: TelegramUpdate, key: string): Promise<void> {
  const t = await getTelegram()
  if (!(t?.teacherChatId && u.chatId === t.teacherChatId)) {
    void answerCallback(u, '🔒 فقط استاد')
    return
  }
  const { getTeacherNotifPrefs, setTeacherNotifPref, TEACHER_NOTIF_DEFS } = await import('./notif-prefs')
  if (!TEACHER_NOTIF_DEFS.some((d) => d.key === key)) {
    void answerCallback(u, 'رویداد ناشناخته')
    return
  }
  const prefs = await getTeacherNotifPrefs()
  const next = !prefs[key as keyof typeof prefs]
  await setTeacherNotifPref(key as never, next)
  void answerCallback(u, next ? 'روشن شد ✅' : 'خاموش شد ⚪')
  // بازرندر ماتریس در همان پنل
  const fresh = await getTeacherNotifPrefs()
  const rows: TgKeyboardButton[][] = TEACHER_NOTIF_DEFS.map((d) => [
    { text: `${fresh[d.key] ? '✅' : '⚪'} ${d.label}`, callbackData: `tn:${d.key}` },
  ])
  rows.push([{ text: '🔙 بازگشت', callbackData: 'mn:tsettings' }, { text: '🏠 خانه', callbackData: 'mn:thome' }])
  await deliverPanel(
    u,
    [
      '🚨 <b>ماتریس اعلان‌های من</b>',
      '',
      'برای هر رویداد جداگانه انتخاب کن اعلان بگیری یا نه:',
      '✅ = اعلان می‌آید · ⚪ = خاموش',
    ].join('\n'),
    rows
  )
}
