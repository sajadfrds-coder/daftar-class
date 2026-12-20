import { db } from '@/lib/db'
import {
  getTelegram,
  isOwnerChat,
  sendTelegramHtml,
  deliverPanel,
  answerCallback,
  escapeTelegramHtml,
  setConversation,
  dropConversation,
} from '@/lib/telegram'
import type { TelegramUpdate, TgKeyboardButton } from '@/lib/telegram'
import {
  TICKET_SUBJECTS,
  TICKET_URGENCY,
  TICKET_IMPORTANCE,
  TICKET_FILTERS,
  createTicket,
  notifyTeacherNewTicket,
  ticketStats,
  ticketCardHtml,
  replyTicket,
  closeTicket,
  ticketWhere,
  paginate,
  subjectFa,
  urgencyFa,
  importanceFa,
  PRIORITY_FA,
  TICKET_STATUS_FA,
  faCount,
  shortId,
  MAX_MESSAGE,
  type TicketSubject,
  type TicketUrgency,
  type TicketImportance,
  type TicketPriority,
  type TicketFilter,
} from '@/lib/tickets'
import {
  STUDENT_NOTIF_DEFS,
  studentNotifPrefs,
  setStudentNotifPref,
  TEACHER_NOTIF_DEFS,
  getTeacherNotifPrefs,
  setTeacherNotifPref,
} from '@/lib/notif-prefs'
import { faDigits, formatJalali } from '@/lib/jalali'

/**
 * ————————————————————————————————————————————————
 *  تیکت — بازنویسیِ کامل (نسخهٔ ۵۶) — لایهٔ ربات
 *
 *  این ماژول فقط lazy از telegram.ts صدا می‌شود (چرخهٔ import ندارد) و امضای
 *  خروجی‌هایش با dispatcher در telegram.ts ثابت است — روتینگ دست‌نخورده می‌ماند.
 *
 *  نسبت به نسخهٔ قبل:
 *  • ماشین حالتِ صریحِ چهارگامی (موضوع → فوریت → اهمیت → متن) — ضربهٔ بی‌ترتیب
 *    دیگر بی‌صدا به پیش‌فرض نمی‌افتد؛ یا راهنمایی می‌گیرد یا گامِ درست رندر می‌شود
 *  • پیش‌نویس‌ها با TTL هرس می‌شوند (نه فقط وقتی نقشه پر شد) + سقف سخت حافظه
 *  • لیست استاد صفحه‌بندی دارد (tick:go:<فیلتر>:<صفحه>) — دیگر از تیکت ۹ به بعد خبری نیست
 *  • هر مسیر خطا callback را جواب می‌دهد — ساعت‌شنی تلگرام هیچ‌جا نمی‌چرخد
 *  • «ثبت تیکت» و «اعلان‌های من» فقط یک کوئریِ شاگرد می‌زنند (کمک‌تابعِ مشترک)
 * ————————————————————————————————————————————————
 */

// ————————— ماشین حالتِ پیش‌نویس ثبت تیکت —————————

const TICKET_DRAFT_TTL_MS = 30 * 60_000 // دور ۵۴ — پیش‌نویسِ نیمه‌کاره بیش از ۳۰ دقیقه دور ریخته می‌شود
const DRAFT_MAX = 200 // سقف سختِ حافظه — فراتر از آن، کهنه‌ترین‌ها بیرون می‌روند
const TICKET_PAGE_SIZE = 8

type DraftStep = 'subject' | 'urgency' | 'importance' | 'text'

interface TicketDraft {
  step: DraftStep
  subject?: TicketSubject
  urgency?: TicketUrgency
  importance?: TicketImportance
  at: number
}

const ticketDrafts = new Map<string, TicketDraft>()

function pruneDrafts(): void {
  const cutoff = Date.now() - TICKET_DRAFT_TTL_MS
  for (const [k, v] of ticketDrafts) if (v.at < cutoff) ticketDrafts.delete(k)
  while (ticketDrafts.size > DRAFT_MAX) {
    let oldestKey: string | null = null
    let oldestAt = Infinity
    for (const [k, v] of ticketDrafts) if (v.at < oldestAt) { oldestAt = v.at; oldestKey = k }
    if (!oldestKey) break
    ticketDrafts.delete(oldestKey)
  }
}

/** پیش‌نویسِ گفتگو را برمی‌گرداند و تازگی‌اش را تازه می‌کند؛ کهنهٔ مانده را undefined */
function draftOf(chatId: string): TicketDraft | undefined {
  pruneDrafts()
  const d = ticketDrafts.get(chatId)
  if (d) d.at = Date.now()
  return d
}

function startDraft(chatId: string): TicketDraft {
  pruneDrafts()
  const d: TicketDraft = { step: 'subject', at: Date.now() }
  ticketDrafts.set(chatId, d)
  return d
}

// ————————— کمک‌تابع‌های مشترک —————————

function studentOf(chatId: string) {
  return db.student.findFirst({
    where: { telegramChatId: chatId, archived: false },
    select: { id: true, name: true, notifPrefs: true },
  })
}

async function isTeacherChat(chatId: string): Promise<boolean> {
  // دور ۵۴ — مالکِ کد-قفل: بدون وابستگی به DB همیشه استاد است
  if (isOwnerChat(chatId)) return true
  const t = await getTelegram()
  return Boolean(t?.teacherChatId && chatId === t.teacherChatId)
}

/** گیتِ استاد — در مسیر رد، callback هم جواب داده می‌شود (ساعت‌شنی نمی‌چرخد) */
async function teacherGate(u: TelegramUpdate): Promise<boolean> {
  if (!(await isTeacherChat(u.chatId))) {
    void answerCallback(u, '🔒 فقط استاد')
    return false
  }
  return true
}

function chunk2<T>(arr: T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += 2) out.push(arr.slice(i, i + 2))
  return out
}

const cancelRow = (): TgKeyboardButton[][] => [[{ text: '❌ انصراف', callbackData: 'tick:x' }]]

// ————————— صفحه‌های چهارگام —————————

function subjectScreen(): { html: string; kb: TgKeyboardButton[][] } {
  return {
    html: ['🎫 <b>ثبت تیکت</b>', '', 'گام ۱ از ۴ — <b>موضوع</b> تیکتت چیست؟'].join('\n'),
    kb: [
      ...chunk2(
        TICKET_SUBJECTS.map((s) => ({ text: `${s.emoji} ${s.label}`, callbackData: `tks:${s.key}` }))
      ),
      ...cancelRow(),
    ],
  }
}

function urgencyScreen(d: TicketDraft): { html: string; kb: TgKeyboardButton[][] } {
  return {
    html: [
      '🎫 <b>ثبت تیکت</b>',
      `موضوع: <b>${subjectFa(d.subject || 'other')}</b>`,
      '',
      'گام ۲ از ۴ — <b>فوریت</b>: تا کی پاسخ/رسیدگی می‌خواهی؟',
    ].join('\n'),
    kb: [
      ...TICKET_URGENCY.map((x) => [{ text: x.label, callbackData: `tku:${x.key}` }]),
      ...cancelRow(),
    ],
  }
}

function importanceScreen(d: TicketDraft): { html: string; kb: TgKeyboardButton[][] } {
  return {
    html: [
      '🎫 <b>ثبت تیکت</b>',
      `موضوع: <b>${subjectFa(d.subject || 'other')}</b> · فوریت: <b>${urgencyFa(d.urgency || 'normal')}</b>`,
      '',
      'گام ۳ از ۴ — <b>اهمیت</b>: این موضوع چقدر برای پیشرفتت مهم است؟',
    ].join('\n'),
    kb: [
      ...TICKET_IMPORTANCE.map((x) => [{ text: x.label, callbackData: `ticki:${x.key}` }]),
      ...cancelRow(),
    ],
  }
}

function textScreen(d: TicketDraft): { html: string; kb: TgKeyboardButton[][] } {
  return {
    html: [
      '🎫 <b>ثبت تیکت</b> — گام ۴ از ۴',
      `موضوع: <b>${subjectFa(d.subject || 'other')}</b>`,
      `ماتریس: فوریت «${urgencyFa(d.urgency || 'normal')}» × اهمیت «${importanceFa(d.importance || 'medium')}»`,
      '',
      'حالا <b>متن تیکت</b> را بنویس و بفرست — جزئیات کامل کمک می‌کند سریع‌تر حل شود.',
    ].join('\n'),
    kb: cancelRow(),
  }
}

function renderStep(u: TelegramUpdate, d: TicketDraft): Promise<void> {
  const sc =
    d.step === 'subject'
      ? subjectScreen()
      : d.step === 'urgency'
        ? urgencyScreen(d)
        : d.step === 'importance'
          ? importanceScreen(d)
          : textScreen(d)
  return deliverPanel(u, sc.html, sc.kb)
}

// ————————— جریان ثبت تیکت توسط شاگرد —————————

/** شروع ثبت تیکت — دکمهٔ «🎫 ثبت تیکت» در تنظیمات شاگرد (tick:new) */
export async function ticketStart(u: TelegramUpdate): Promise<void> {
  const s = await studentOf(u.chatId)
  if (!s) {
    void answerCallback(u, '🔒 تیکت برای شاگردهای کلاس فعال است')
    return
  }
  void answerCallback(u)
  startDraft(u.chatId)
  const sc = subjectScreen()
  await deliverPanel(u, sc.html, sc.kb)
}

export async function ticketPickSubject(u: TelegramUpdate, key: string): Promise<void> {
  if (!TICKET_SUBJECTS.some((s) => s.key === key)) {
    void answerCallback(u, 'موضوع نامعتبر')
    return
  }
  void answerCallback(u)
  // ضربهٔ بدون جریان → جریانِ تازه؛ ضربهٔ وسطِ جریان → ویرایشِ همان فیلد و ماندن در گامِ جاری
  const d = draftOf(u.chatId) ?? startDraft(u.chatId)
  d.subject = key as TicketSubject
  if (d.step === 'subject') d.step = 'urgency'
  await renderStep(u, d)
}

export async function ticketPickUrgency(u: TelegramUpdate, key: string): Promise<void> {
  if (!TICKET_URGENCY.some((s) => s.key === key)) {
    void answerCallback(u, 'فوریت نامعتبر')
    return
  }
  const d = draftOf(u.chatId)
  if (!d || !d.subject) {
    void answerCallback(u, 'اول موضوع را انتخاب کن')
    const sc = subjectScreen()
    await deliverPanel(u, sc.html, sc.kb)
    return
  }
  void answerCallback(u)
  d.urgency = key as TicketUrgency
  if (d.step === 'urgency') d.step = 'importance'
  await renderStep(u, d)
}

export async function ticketPickImportance(u: TelegramUpdate, key: string): Promise<void> {
  if (!TICKET_IMPORTANCE.some((s) => s.key === key)) {
    void answerCallback(u, 'اهمیت نامعتبر')
    return
  }
  const d = draftOf(u.chatId)
  if (!d || !d.subject || !d.urgency) {
    void answerCallback(u, !d?.subject ? 'اول موضوع را انتخاب کن' : 'اول فوریت را انتخاب کن')
    await renderStep(u, d ?? startDraft(u.chatId))
    return
  }
  void answerCallback(u)
  d.importance = key as TicketImportance
  if (d.step === 'importance') {
    d.step = 'text'
    // منتظر متن تیکت — conversation kind «ticket» در telegram.ts اداره می‌شود
    setConversation(u.chatId, 'ticket', '')
  }
  await renderStep(u, d)
}

/** متن تیکت رسید → ثبت نهایی + اعلام استاد (با ماتریس اعلان استاد) */
export async function handleTicketText(u: TelegramUpdate): Promise<void> {
  const text = (u.text || '').trim()
  if (!text) return
  const d = draftOf(u.chatId)
  if (!d || d.step !== 'text' || !d.subject || !d.urgency || !d.importance) {
    // دیگر هیچ تیکتی با پیش‌فرضِ خاموش ساخته نمی‌شود — متنِ بی‌جریان راهنمایی می‌گیرد
    await sendTelegramHtml(u.chatId, 'برای ثبت تیکت از دکمهٔ «🎫 ثبت تیکت» یا دستور /ticket شروع کن 🙏')
    return
  }
  const s = await studentOf(u.chatId)
  if (!s) {
    ticketDrafts.delete(u.chatId)
    await sendTelegramHtml(u.chatId, '🔒 تیکت برای شاگردهای کلاس فعال است.')
    return
  }
  ticketDrafts.delete(u.chatId)
  const t = await createTicket({
    studentId: s.id,
    chatId: u.chatId,
    name: s.name,
    subject: d.subject,
    urgency: d.urgency,
    importance: d.importance,
    message: text.slice(0, MAX_MESSAGE),
  })
  // ——— فاز ۲ (دور ۵۷) — اعلان بی‌صدای تیکت ———
  // پیش از این «به استاد اعلام شد» همیشه (حتی وقتی ماتریس اعلان استاد خاموش بود
  // یا ارسال شکست خورده بود) به شاگرد گفته می‌شد و شکست هیچ ردی نداشت.
  // حالا: نتیجهٔ واقعیِ تحویل به شاگرد صادقانه گفته می‌شود و رخدادِ نرسیدن
  // در BotEvent ثبت می‌شود (لاگ/ریتروی در داشبورد استاد).
  const notify = await notifyTeacherNewTicket(t).catch(() => ({ sent: false, reason: 'error' as const }))
  if (!notify.sent) {
    await db.botEvent
      .create({
        data: { kind: 'warn', chatId: u.chatId, studentId: s.id, title: `اعلان تیکت ${shortId(t.id)} به استاد نرسید (${notify.reason})`, detail: `ticket:${t.id}` },
      })
      .catch(() => {})
  }
  await sendTelegramHtml(
    u.chatId,
    [
      `🎫 تیکتت ثبت شد — شماره: <code>${shortId(t.id)}</code>`,
      `اولویت: <b>${PRIORITY_FA[t.priority as TicketPriority]}</b>`,
      '',
      notify.sent
        ? 'به استاد اعلام شد؛ جواب که داد همین‌جا خبرت می‌آید 🌻'
        : 'تیکت در فهرست استاد ثبت شده و از پنل استاد دیده می‌شود — اعلان فوری الان نرسید و پیگیری‌اش ثبت شد. 📋',
    ].join('\n')
  )
  await db.botEvent
    .create({
      data: { kind: 'info', chatId: u.chatId, studentId: s.id, title: `تیکت جدید ${shortId(t.id)} (${t.priority})` },
    })
    .catch(() => {})
}

/** انصراف */
export async function ticketCancel(u: TelegramUpdate): Promise<void> {
  void answerCallback(u, 'انصراف ثبت شد')
  ticketDrafts.delete(u.chatId)
  dropConversation(u.chatId)
  await deliverPanel(u, 'ثبت تیکت لغو شد 🙏')
}

// ————————— مدیریت تیکت برای استاد —————————

export async function ticketsScreen(u: TelegramUpdate, arg: string): Promise<void> {
  if (!(await teacherGate(u))) return
  void answerCallback(u)
  // آرگومان: «فیلتر» یا «فیلتر:صفحه» — router در telegram.ts کلِ دنباله را می‌دهد
  const [rawFilter, rawPage] = String(arg || '').split(':')
  const f: TicketFilter = (
    TICKET_FILTERS.some((x) => x.key === rawFilter) ? rawFilter : 'open'
  ) as TicketFilter
  const st = await ticketStats()
  const total = f === 'p1' ? st.p1 : st[f]
  const pg = paginate(Number(rawPage) || 1, total, TICKET_PAGE_SIZE)
  const items = await db.ticket.findMany({
    where: ticketWhere(f),
    orderBy: [{ priority: 'asc' }, { lastActivityAt: 'desc' }],
    skip: pg.skip,
    take: pg.take,
  })
  const lines: string[] = [
    '🎫 <b>تیکت‌ها</b>',
    '',
    `باز: <b>${faCount(st.open)}</b> · پاسخ‌داده: <b>${faCount(st.answered)}</b> · بسته: <b>${faCount(st.closed)}</b> · فوری P1: <b>${faCount(st.p1)}</b>`,
  ]
  if (items.length === 0) {
    lines.push('', 'هیچ تیکتی در این وضعیت نیست 🌻')
  } else {
    lines.push(
      '',
      `نمایش ${faCount(pg.skip + 1)}–${faCount(pg.skip + items.length)} از ${faCount(total)}`,
      ''
    )
    for (const t of items) {
      const pr = PRIORITY_FA[t.priority as TicketPriority] || t.priority
      lines.push(
        `• ${pr} — <b>${escapeTelegramHtml(t.name || 'ناشناس')}</b> · ${subjectFa(t.subject)}\n  <code>${shortId(t.id)}</code> · ${TICKET_STATUS_FA[t.status as keyof typeof TICKET_STATUS_FA] || t.status} · ${formatJalali(t.lastActivityAt)}`
      )
    }
    lines.push('', 'برای جزئیات/پاسخ، دکمهٔ تیکت را بزن 👇')
  }
  const kb: TgKeyboardButton[][] = items.map((t) => [
    {
      text: `${PRIORITY_FA[t.priority as TicketPriority]?.slice(0, 2) || '•'} ${t.name || 'ناشناس'} · ${shortId(t.id)}`,
      callbackData: `tick:view:${t.id}`,
    },
  ])
  if (pg.pages > 1) {
    const nav: TgKeyboardButton[] = []
    if (pg.current > 1) nav.push({ text: '◀ قبلی', callbackData: `tick:go:${f}:${pg.current - 1}` })
    nav.push({ text: `صفحهٔ ${faDigits(pg.current)} از ${faDigits(pg.pages)}`, callbackData: `tick:go:${f}:${pg.current}` })
    if (pg.current < pg.pages) nav.push({ text: 'بعدی ▶', callbackData: `tick:go:${f}:${pg.current + 1}` })
    kb.push(nav)
  }
  kb.push(
    TICKET_FILTERS.map((x) => ({
      text: x.key === f ? `${x.label} ✓` : x.label,
      callbackData: `tick:go:${x.key}`,
    }))
  )
  kb.push([{ text: '🏠 خانه', callbackData: 'mn:thome' }])
  await deliverPanel(u, lines.join('\n'), kb)
}

export async function ticketView(u: TelegramUpdate, id: string): Promise<void> {
  if (!(await teacherGate(u))) return
  // آپدیت بزرگ — انصراف از پاسخ، گفتگوی مسلح را می‌بندد (قبلاً متنِ بعدیِ استاد
  // بی‌صدا به‌عنوان پاسخ تیکت می‌رفت)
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
  kb.push([
    { text: '🎫 همهٔ تیکت‌ها', callbackData: `tick:go:${t.status === 'closed' ? 'closed' : 'open'}` },
    { text: '🏠 خانه', callbackData: 'mn:thome' },
  ])
  await deliverPanel(u, ticketCardHtml(t), kb)
}

export async function ticketReplyPrompt(u: TelegramUpdate, id: string): Promise<void> {
  if (!(await teacherGate(u))) return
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
      `<code>${shortId(t.id)}</code> از <b>${escapeTelegramHtml(t.name || 'ناشناس')}</b>`,
      '',
      'متن پاسخ را بنویس و بفرست — مستقیم به شاگرد در تلگرامش می‌رسد.',
    ].join('\n'),
    [[{ text: '❌ انصراف', callbackData: `tick:view:${t.id}` }]]
  )
  setConversation(u.chatId, 'ticket_reply', t.id)
}

export async function handleTicketReplyText(u: TelegramUpdate, ticketId: string): Promise<void> {
  const text = (u.text || '').trim()
  if (!text) return
  if (!(await isTeacherChat(u.chatId))) return
  const r = await replyTicket(ticketId, text)
  if (!r.ok) {
    await sendTelegramHtml(u.chatId, r.errorFa || 'تیکت پیدا نشد 🤔')
    return
  }
  // آپدیت بزرگ — استاد دیگر دروغِ «تحویل شد» نمی‌شنود؛ شکستِ ارسال صادقانه گزارش می‌شود
  await sendTelegramHtml(
    u.chatId,
    r.delivered
      ? '✅ پاسخ رفت و به شاگرد در تلگرامش تحویل شد.'
      : '⚠️ پاسخ ثبت شد ولی ارسال تلگرامی ناموفق بود — دوباره تلاش کن یا از پنل وب پیگیری کن.'
  )
  // کارتِ به‌روزشده از خودِ نتیجهٔ replyTicket می‌آید — بدون کوئریِ دوباره
  if (r.ticket) {
    await deliverPanel(u, ticketCardHtml(r.ticket), [
      [{ text: '🎫 تیکت‌ها', callbackData: 'tick:go:answered' }, { text: '🏠 خانه', callbackData: 'mn:thome' }],
    ])
  }
}

export async function ticketClose(u: TelegramUpdate, id: string): Promise<void> {
  if (!(await teacherGate(u))) return
  // آپدیت بزرگ — اطلاعِ بسته‌شدن داخلِ closeTicket است (وب هم خبر می‌دهد + ماتریس شاگرد)؛
  // بستنِ تیکتِ بسته idempotent است و اعلانِ دوباره‌گانی نمی‌سازد
  const r = await closeTicket(id)
  void answerCallback(u, r.ok ? (r.alreadyClosed ? 'قبلاً بسته بود' : 'بسته شد') : 'پیدا نشد')
  if (!r.ok) {
    await deliverPanel(u, 'این تیکت دیگر موجود نیست 🤔')
    return
  }
  await ticketsScreen(u, 'closed')
}

// ————————— اعلان‌های شخصی شاگرد (ماتریس) —————————

/** محتوای صفحهٔ «🔔 اعلان‌های من» — هر شاگرد برای هر فعالیت روشن/خاموش می‌کند */
export async function studentNotifsScreen(u: TelegramUpdate): Promise<{ html: string; keyboard: TgKeyboardButton[][] }> {
  const s = await studentOf(u.chatId)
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
  const def = STUDENT_NOTIF_DEFS.find((d) => d.key === key)
  if (!def) {
    void answerCallback(u, 'رویداد ناشناخته')
    await studentNotifScreen(u)
    return
  }
  const s = await studentOf(u.chatId)
  if (!s) {
    void answerCallback(u, '🔒 فقط برای شاگردها')
    return
  }
  const prefs = studentNotifPrefs(s.notifPrefs)
  const next = !prefs[def.key]
  await setStudentNotifPref(s.id, def.key, next)
  void answerCallback(u, next ? 'روشن شد ✅' : 'خاموش شد ⚪')
  await studentNotifScreen(u)
}

export async function handleStudentNotifAll(u: TelegramUpdate, on: boolean): Promise<void> {
  const s = await studentOf(u.chatId)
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

// ————————— ماتریس اعلان استاد —————————

/** رندر صفحهٔ ماتریس اعلان استاد — مشترک بین ورودی (mn:tnotifs) و بازرندرِ تاگل (tn:<key>) */
async function renderTeacherNotifsScreen(u: TelegramUpdate): Promise<void> {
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

/**
 * صفحهٔ «🚨 اعلان‌های من» منوی استاد — فاز ۲ (دور ۵۷).
 * دکمهٔ mn:tnotifs از نسخه‌های قبل فرستاده می‌شد ولی نه در PAGES بود و نه
 * هندلری داشت — هر ضربه «این صفحه پیدا نشد 🙏» می‌گرفت. حالا ماتریس اعلان
 * استاد از همین‌جا باز می‌شود (تاگل‌های tn:<key> از قبل کار می‌کردند).
 */
export async function teacherNotifsScreen(u: TelegramUpdate): Promise<void> {
  if (!(await teacherGate(u))) return
  void answerCallback(u)
  await renderTeacherNotifsScreen(u)
}

/** تغییر یک رویداد در ماتریس اعلان استاد (tn:<key>) و بازرندر صفحه */
export async function handleTeacherNotifToggle(u: TelegramUpdate, key: string): Promise<void> {
  const t = await getTelegram()
  if (!(t?.teacherChatId && u.chatId === t.teacherChatId)) {
    void answerCallback(u, '🔒 فقط استاد')
    return
  }
  if (!TEACHER_NOTIF_DEFS.some((d) => d.key === key)) {
    void answerCallback(u, 'رویداد ناشناخته')
    return
  }
  const prefs = await getTeacherNotifPrefs()
  const next = !prefs[key as keyof typeof prefs]
  await setTeacherNotifPref(key as never, next)
  void answerCallback(u, next ? 'روشن شد ✅' : 'خاموش شد ⚪')
  // بازرندر ماتریس در همان پنل (رندر مشترک با صفحهٔ ورودی — نه کپی دوباره)
  await renderTeacherNotifsScreen(u)
}
