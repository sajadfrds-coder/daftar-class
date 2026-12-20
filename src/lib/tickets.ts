import { db } from '@/lib/db'
import { escapeTelegramHtml, sendTelegramHtml, getTelegram } from '@/lib/telegram'
import { faDigits, formatJalali } from '@/lib/jalali'
import { teacherNotifOn, studentNotifOnById } from '@/lib/notif-prefs'
import type { Prisma, Ticket } from '@prisma/client'

/**
 * ————————————————————————————————————————————————
 *  تیکت — بازنویسیِ کامل (نسخهٔ ۵۶)
 *  هستهٔ دامنه: ماتریس موضوع × فوریت × اهمیت → اولویت P1..P4 (اقتباس آیزنهاورئی)
 *
 *  اصول این بازنویسی:
 *  • یک منبعِ واحد برای فیلترها/متن‌ها/ماتریس — ربات و وب هر دو از همین می‌خوانند
 *  • کوئریِ آمار: ۱ groupBy + ۱ count (پیش از این ۴ count جدا بود)
 *  • بستنِ تیکتِ بسته idempotent است — دیگر اعلانِ دوبارهٔ «بسته شد» به شاگرد نمی‌رود
 *  • پاسخِ استاد رکوردِ به‌روزشده را برمی‌گرداند — تماس‌گیر دیگر findUnique اضافه نمی‌زند
 * ————————————————————————————————————————————————
 */

export type TicketSubject = 'class' | 'homework' | 'finance' | 'technical' | 'suggestion' | 'other'
export type TicketUrgency = 'low' | 'normal' | 'high' | 'urgent'
export type TicketImportance = 'low' | 'medium' | 'high'
export type TicketPriority = 'P1' | 'P2' | 'P3' | 'P4'
export type TicketStatus = 'open' | 'answered' | 'closed'
/** کلید فیلترهای لیست — مقادیرِ ناشناخته هم پذیرفته می‌شوند (امن: «بازها») */
export type TicketFilter = 'open' | 'answered' | 'closed' | 'p1' | 'all'
/** رکورد کامل تیکت — برای امضای تماس‌گیرها */
export type TicketRecord = Ticket

/** سقف متن تیکت و پاسخ — هم در ربات و هم در وب با همین ثابت‌ها کلمپ می‌شود */
export const MAX_MESSAGE = 4000
export const MAX_REPLY = 2000

export const TICKET_SUBJECTS: { key: TicketSubject; label: string; emoji: string }[] = [
  { key: 'class', label: 'وقت/برنامه کلاس', emoji: '📅' },
  { key: 'homework', label: 'تکلیف و تمرین', emoji: '📚' },
  { key: 'finance', label: 'مالی و شهریه', emoji: '💳' },
  { key: 'technical', label: 'مشکل فنی ربات/پنل', emoji: '🔧' },
  { key: 'suggestion', label: 'پیشنهاد و ایده', emoji: '💡' },
  { key: 'other', label: 'موضوع دیگر', emoji: '💬' },
]

export const TICKET_URGENCY: { key: TicketUrgency; label: string; score: number }[] = [
  { key: 'low', label: 'آنی نیست', score: 1 },
  { key: 'normal', label: 'این هفته', score: 2 },
  { key: 'high', label: 'امروز/فردا', score: 3 },
  { key: 'urgent', label: 'همین الان!', score: 4 },
]

export const TICKET_IMPORTANCE: { key: TicketImportance; label: string; score: number }[] = [
  { key: 'low', label: 'کم', score: 1 },
  { key: 'medium', label: 'متوسط', score: 2 },
  { key: 'high', label: 'زیاد', score: 3 },
]

/** فیلترهای لیست تیکت استاد — منبعِ واحد برای دکمه‌های ربات و آیندهٔ وب */
export const TICKET_FILTERS: { key: 'open' | 'answered' | 'p1' | 'closed'; label: string }[] = [
  { key: 'open', label: '🔵 باز' },
  { key: 'answered', label: '🟣 پاسخ‌داده' },
  { key: 'p1', label: '🔴 فوری' },
  { key: 'closed', label: '✅ بسته' },
]

/** فوریت×اهمیت → اولویت (ماتریس): P1 فوری+مهم … P4 کم/کم */
export function ticketPriority(urgency: TicketUrgency, importance: TicketImportance): TicketPriority {
  const u = TICKET_URGENCY.find((x) => x.key === urgency)?.score ?? 2
  const i = TICKET_IMPORTANCE.find((x) => x.key === importance)?.score ?? 2
  const p = u * i // 1..16
  if (p >= 9) return 'P1' // فوری و مهم
  if (p >= 6) return 'P2'
  if (p >= 3) return 'P3'
  return 'P4'
}

export const PRIORITY_FA: Record<TicketPriority, string> = {
  P1: '🔴 فوری و مهم',
  P2: '🟠 مهم / نیمه‌فوری',
  P3: '🟡 معمولی',
  P4: '🟢 کم',
}

export const TICKET_STATUS_FA: Record<TicketStatus, string> = {
  open: '🔵 باز',
  answered: '🟣 پاسخ‌داده',
  closed: '✅ بسته',
}

export function subjectFa(key: string): string {
  return TICKET_SUBJECTS.find((s) => s.key === key)?.label ?? key
}
export function urgencyFa(key: string): string {
  return TICKET_URGENCY.find((s) => s.key === key)?.label ?? key
}
export function importanceFa(key: string): string {
  return TICKET_IMPORTANCE.find((s) => s.key === key)?.label ?? key
}

/** شمارهٔ کوتاه تیکت برای نمایش — ۶ کاراکتر آخرِ شناسه */
export function shortId(id: string): string {
  return id.slice(-6)
}

/** فیلتر → where پرایسمیا؛ فیلترِ ناشناخته امن‌ترین حالت یعنی «بازها» می‌افتد */
export function ticketWhere(
  filter: string,
  owned?: { studentIds?: string[] } | null
): Prisma.TicketWhereInput {
  const scope: Prisma.TicketWhereInput = owned?.studentIds?.length
    ? { studentId: { in: owned.studentIds } }
    : {}
  if (filter === 'p1') return { ...scope, status: { in: ['open', 'answered'] }, priority: 'P1' }
  if (filter === 'all') return scope
  if (filter === 'open' || filter === 'answered' || filter === 'closed') return { ...scope, status: filter }
  return { ...scope, status: 'open' }
}

/**
 * ریاضیِ صفحه‌بندی — خالص و تست‌پذیر؛ صفحهٔ بیرون از بازه به صفحهٔ معتبرِ
 * نزدیک کلمپ می‌شود (لینکِ کهنه هرگز صفحهٔ خالی نمی‌دهد).
 */
export function paginate(page: number, total: number, size: number): {
  current: number
  pages: number
  skip: number
  take: number
} {
  const pages = Math.max(1, Math.ceil(total / Math.max(1, size)))
  const current = Math.min(pages, Math.max(1, Math.floor(page) || 1))
  return { current, pages, skip: (current - 1) * Math.max(1, size), take: Math.max(1, size) }
}

export interface TicketCreateInput {
  studentId: string | null
  chatId: string | null
  name: string | null
  subject: TicketSubject
  urgency: TicketUrgency
  importance: TicketImportance
  message: string
}

export async function createTicket(input: TicketCreateInput): Promise<TicketRecord> {
  const priority = ticketPriority(input.urgency, input.importance)
  return db.ticket.create({
    data: {
      studentId: input.studentId,
      chatId: input.chatId,
      name: input.name,
      subject: input.subject,
      urgency: input.urgency,
      importance: input.importance,
      priority,
      status: 'open',
      message: input.message.slice(0, MAX_MESSAGE),
    },
  })
}

export interface TicketStats {
  open: number
  answered: number
  closed: number
  p1: number
}

/** آمار سریع برای هدر لیست — ۱ groupBy + ۱ count (پیش از این ۴ count جداگانه بود) */
export async function ticketStats(studentIds?: string[] | null): Promise<TicketStats> {
  // اپدیت فوق‌سنگین — محدودهٔ مالکیت: استادِ غیرِ owner فقط آمار تیکت‌های
  // شاگردهای خودش را می‌بیند (null = بدون فیلتر = owner/ربات)
  const scope: Prisma.TicketWhereInput = studentIds?.length ? { studentId: { in: studentIds } } : {}
  const [groups, p1] = await Promise.all([
    db.ticket.groupBy({ by: ['status'], _count: { _all: true }, where: scope }),
    db.ticket.count({ where: { ...scope, status: { in: ['open', 'answered'] }, priority: 'P1' } }),
  ])
  const n = (s: TicketStatus): number => groups.find((g) => g.status === s)?._count._all ?? 0
  return { open: n('open'), answered: n('answered'), closed: n('closed'), p1 }
}

/** کارت یک تیکت برای استاد (روبات) */
export function ticketCardHtml(t: TicketRecord): string {
  return [
    `🎫 <b>تیکت <code>${shortId(t.id)}</code></b> — ${TICKET_STATUS_FA[t.status as TicketStatus] || t.status}`,
    '',
    `از: <b>${escapeTelegramHtml(t.name || 'ناشناس')}</b>`,
    `موضوع: <b>${subjectFa(t.subject)}</b>`,
    `ماتریس: فوریت <b>${urgencyFa(t.urgency)}</b> × اهمیت <b>${importanceFa(t.importance)}</b>`,
    `اولویت: <b>${PRIORITY_FA[t.priority as TicketPriority] || t.priority}</b>`,
    `ثبت: ${escapeTelegramHtml(formatJalali(t.createdAt))}`,
    '',
    `💬 ${escapeTelegramHtml(t.message.slice(0, 700))}`,
    t.reply ? `\n🟣 <b>پاسخ تو:</b>\n${escapeTelegramHtml(t.reply.slice(0, 400))}` : '',
  ]
    .filter((x) => x !== '')
    .join('\n')
}

/** نتیجهٔ اعلام تیکت به استاد — فاز ۲ (دور ۵۷): پیام شاگرد بر اساس واقعیتِ تحویل ساخته می‌شود، نه ادعای «اعلام شد» */
export interface TeacherNotifyResult {
  sent: boolean
  reason: 'sent' | 'off' | 'no-config' | 'error'
}

/** اعلام تیکت جدید به استاد — با ماتریس اعلان استاد + دکمهٔ عملِ مستقیم */
export async function notifyTeacherNewTicket(t: {
  id: string
  name: string | null
  subject: string
  urgency: string
  importance: string
  priority: string
  message: string
}): Promise<TeacherNotifyResult> {
  const tt = await getTelegram()
  if (!tt?.botToken || !tt.teacherChatId) return { sent: false, reason: 'no-config' }
  if (!(await teacherNotifOn('tickets'))) return { sent: false, reason: 'off' }
  try {
    await sendTelegramHtml(
      tt.teacherChatId,
      [
        `🎫 <b>تیکت جدید</b> (${PRIORITY_FA[t.priority as TicketPriority] || t.priority})`,
        `از <b>${escapeTelegramHtml(t.name || 'ناشناس')}</b> — موضوع: <b>${subjectFa(t.subject)}</b>`,
        `ماتریس: فوریت «${urgencyFa(t.urgency)}» × اهمیت «${importanceFa(t.importance)}»`,
        '',
        escapeTelegramHtml(t.message.slice(0, 500)),
        '',
        `<code>${shortId(t.id)}</code> — با دکمهٔ زیر مستقیم پاسخ بده 👇`,
      ].join('\n'),
      {
        keyboard: [
          [{ text: '💬 دیدن و پاسخ به این تیکت', callbackData: `tick:view:${t.id}` }],
          [{ text: '🎫 همهٔ تیکت‌ها', callbackData: 'tick:go:open' }],
        ],
      }
    )
    return { sent: true, reason: 'sent' }
  } catch {
    // فاز ۲ (دور ۵۷) — شکستِ ارسال دیگر بی‌صدا قورت داده نمی‌شود؛ نتیجه به تماس‌گیر برمی‌گردد
    return { sent: false, reason: 'error' }
  }
}

/** ارسال پاسخ استاد به شاگرد (در گفتگوی ثبت‌کننده) — true یعنی تحویل رفت */
export async function sendTicketReplyToStudent(t: {
  chatId: string | null
  studentId?: string | null
  reply: string
  subject: string
}): Promise<boolean> {
  if (!t.chatId) return false
  // آپدیت بزرگ — کلیدِ «پاسخ تیکت» شاگرد دیگر مرده نیست: خاموشی‌اش واقعاً اعلان را قطع می‌کرد
  if (t.studentId && !(await studentNotifOnById(t.studentId, 'tickets').catch(() => true))) return true
  const r = await sendTelegramHtml(
    t.chatId,
    [
      `🎫 <b>پاسخ تیکت تو رسید</b> (${subjectFa(t.subject)})`,
      '',
      escapeTelegramHtml(t.reply.slice(0, 1200)),
      '',
      'اگر جواب کافی نبود، تیکت تازه بساز. 🌻',
    ].join('\n')
  )
  return r.ok
}

export interface ReplyTicketResult {
  ok: boolean
  delivered: boolean
  errorFa?: string
  /** رکورد پس از ثبت پاسخ — تماس‌گیر بدون کوئریِ دوباره کارت را رندر می‌کند */
  ticket?: TicketRecord
}

export async function replyTicket(ticketId: string, reply: string): Promise<ReplyTicketResult> {
  const t = await db.ticket.findUnique({ where: { id: ticketId } })
  if (!t) return { ok: false, delivered: false, errorFa: 'تیکت پیدا نشد' }
  // آپدیت بزرگ — پاسخ به تیکتِ بسته دیگر بی‌صدا آن را بازنمی‌کند
  if (t.status === 'closed') return { ok: false, delivered: false, errorFa: 'این تیکت بسته شده — اول بازش کن' }
  const ticket = await db.ticket.update({
    where: { id: ticketId },
    data: {
      reply: reply.slice(0, MAX_REPLY),
      repliedAt: new Date(),
      status: 'answered',
      lastActivityAt: new Date(),
    },
  })
  // آپدیت بزرگ — شکستِ ارسال دیگر پنهان نمی‌ماند: استاد واقعیتِ تحویل را می‌بیند
  const delivered = await sendTicketReplyToStudent({
    chatId: t.chatId,
    studentId: t.studentId,
    reply,
    subject: t.subject,
  }).catch(() => false)
  return { ok: true, delivered: Boolean(delivered), ticket }
}

export interface CloseTicketResult {
  ok: boolean
  errorFa?: string
  /** بستنِ تیکتِ بسته → ok با alreadyClosed و بدون اعلانِ دوباره به شاگرد */
  alreadyClosed?: boolean
  ticket?: TicketRecord
}

export async function closeTicket(ticketId: string): Promise<CloseTicketResult> {
  // ——— فاز ۲ (دور ۵۷) — بستن اتمیک (رفع TOCTOU) ———
  // الگوی قبلی «findUnique ← چک status ← update» بود: دو بستنِ هم‌زمان (دو
  // پروسه، دو تب استاد، یا دابل‌کلیک) هر دو status=open می‌دیدند، هر دو
  // update می‌زدند و شاگرد دو پیام «بسته شد» می‌گرفت. حالا خودِ UPDATE شرطِ
  // «هنوز باز» را اتمیک چک می‌کند — فقط برندهٔ اول اعلان می‌فرستد.
  const claimed = await db.ticket.updateMany({
    where: { id: ticketId, status: { not: 'closed' } },
    data: { status: 'closed', lastActivityAt: new Date() },
  })
  if (claimed.count === 0) {
    const existing = await db.ticket.findUnique({ where: { id: ticketId } })
    if (!existing) return { ok: false, errorFa: 'تیکت پیدا نشد' }
    return { ok: true, ticket: existing, alreadyClosed: true }
  }
  const ticket = await db.ticket.findUnique({ where: { id: ticketId } })
  if (!ticket) return { ok: false, errorFa: 'تیکت پیدا نشد' }
  // آپدیت بزرگ — بستن از وب هم به شاگرد خبر می‌دهد (قبلاً فقط ربات خبر می‌داد) + ماتریس اعلان شاگرد
  if (ticket.chatId) {
    const wants = ticket.studentId ? await studentNotifOnById(ticket.studentId, 'tickets').catch(() => true) : true
    if (wants) {
      await sendTelegramHtml(
        ticket.chatId,
        `🎫 تیکت <code>${shortId(ticketId)}</code> بسته شد.\nاگر هنوز حل نشده، تیکت تازه بساز. 🌻`
      ).catch(() => {})
    }
  }
  return { ok: true, ticket }
}

export function faCount(n: number): string {
  return faDigits(String(n))
}
