import { db } from '@/lib/db'
import { escapeTelegramHtml } from '@/lib/telegram'
import { faDigits } from '@/lib/jalali'
import { formatJalali } from '@/lib/jalali'
import { teacherNotifOn, studentNotifOnById } from '@/lib/notif-prefs'

/**
 * ————————————————————————————————————————————————
 *  نسخهٔ ۳۲ — منطق دامنهٔ تیکت
 *  ماتریس: موضوع × فوریت × اهمیت → اولویت P1..P4 (اقتباس آیزنهاوئری)
 * ————————————————————————————————————————————————
 */

export type TicketSubject = 'class' | 'homework' | 'finance' | 'technical' | 'suggestion' | 'other'
export type TicketUrgency = 'low' | 'normal' | 'high' | 'urgent'
export type TicketImportance = 'low' | 'medium' | 'high'
export type TicketPriority = 'P1' | 'P2' | 'P3' | 'P4'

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

export const TICKET_STATUS_FA: Record<string, string> = {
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

export interface TicketCreateInput {
  studentId: string | null
  chatId: string | null
  name: string | null
  subject: TicketSubject
  urgency: TicketUrgency
  importance: TicketImportance
  message: string
}

export async function createTicket(input: TicketCreateInput) {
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
      message: input.message,
    },
  })
}

/** آمار سریع برای هدر لیست */
export async function ticketStats(studentIds?: string[] | null) {
  // اپدیت فوق‌سنگین — محدودهٔ مالکیت: استادِ غیرِ owner فقط آمار تیکت‌های
  // شاگردهای خودش را می‌بیند (null = بدون فیلتر = owner/ربات)
  const scope = studentIds ? { studentId: { in: studentIds } } : {}
  const [open, answered, closed, p1] = await Promise.all([
    db.ticket.count({ where: { status: 'open', ...scope } }),
    db.ticket.count({ where: { status: 'answered', ...scope } }),
    db.ticket.count({ where: { status: 'closed', ...scope } }),
    db.ticket.count({ where: { status: { in: ['open', 'answered'] }, priority: 'P1', ...scope } }),
  ])
  return { open, answered, closed, p1 }
}

/** کارت یک تیکت برای استاد (روبات) */
export function ticketCardHtml(t: {
  id: string
  name: string | null
  subject: string
  urgency: string
  importance: string
  priority: string
  status: string
  message: string
  reply: string | null
  createdAt: Date
  lastActivityAt: Date
}): string {
  const shortId = t.id.slice(-6)
  return [
    `🎫 <b>تیکت <code>${shortId}</code></b> — ${TICKET_STATUS_FA[t.status] || t.status}`,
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

/** اعلام تیکت جدید به استاد — با ماتریس اعلان استاد
 * دور ۵۴ — کارت اعلان حالا دکمهٔ عمل دارد: بازکردن مستقیم تیکت + لیست تیکت‌ها.
 * پیش از این متنِ «از پنل مدیریت ← تیکت‌ها پاسخ بده» بدون هیچ دکمه‌ای می‌رفت و
 * استاد از داخل ربات راهی برای رسیدن به تیکت نداشت. */
export async function notifyTeacherNewTicket(t: {
  id: string
  name: string | null
  subject: string
  urgency: string
  importance: string
  priority: string
  message: string
}): Promise<void> {
  const { sendTelegramHtml, getTelegram } = await import('@/lib/telegram')
  const tt = await getTelegram()
  if (!tt?.botToken || !tt.teacherChatId) return
  if (!(await teacherNotifOn('tickets'))) return
  const shortId = t.id.slice(-6)
  await sendTelegramHtml(
    tt.teacherChatId,
    [
      `🎫 <b>تیکت جدید</b> (${PRIORITY_FA[t.priority as TicketPriority] || t.priority})`,
      `از <b>${escapeTelegramHtml(t.name || 'ناشناس')}</b> — موضوع: <b>${subjectFa(t.subject)}</b>`,
      `ماتریس: فوریت «${urgencyFa(t.urgency)}» × اهمیت «${importanceFa(t.importance)}»`,
      '',
      escapeTelegramHtml(t.message.slice(0, 500)),
      '',
      `<code>${shortId}</code> — با دکمهٔ زیر مستقیم پاسخ بده 👇`,
    ].join('\n'),
    {
      keyboard: [
        [{ text: '💬 دیدن و پاسخ به این تیکت', callbackData: `tick:view:${t.id}` }],
        [{ text: '🎫 همهٔ تیکت‌ها', callbackData: 'tick:go:open' }],
      ],
    }
  )
}

/** ارسال پاسخ استاد به شاگرد (در گفتگوی ثبت‌کننده) */
export async function sendTicketReplyToStudent(t: {
  chatId: string | null
  studentId?: string | null
  name: string | null
  reply: string
  priority: string
  subject: string
}): Promise<boolean> {
  if (!t.chatId) return false
  // آپدیت بزرگ — کلیدِ «پاسخ تیکت» شاگرد دیگر مرده نیست: خاموشی‌اش واقعاً اعلان را قطع می‌کرد
  if (t.studentId && !(await studentNotifOnById(t.studentId, 'tickets').catch(() => true))) return true
  const { sendTelegramHtml } = await import('@/lib/telegram')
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

export async function replyTicket(
  ticketId: string,
  reply: string
): Promise<{ ok: boolean; delivered: boolean; errorFa?: string }> {
  const t = await db.ticket.findUnique({ where: { id: ticketId } })
  if (!t) return { ok: false, delivered: false, errorFa: 'تیکت پیدا نشد' }
  // آپدیت بزرگ — پاسخ به تیکتِ بسته دیگر بی‌صدا آن را بازنمی‌کند
  if (t.status === 'closed') return { ok: false, delivered: false, errorFa: 'این تیکت بسته شده — اول بازش کن' }
  await db.ticket.update({
    where: { id: ticketId },
    data: { reply: reply.slice(0, 2000), repliedAt: new Date(), status: 'answered', lastActivityAt: new Date() },
  })
  // آپدیت بزرگ — شکستِ ارسال دیگر پنهان نمی‌ماند: استاد واقعیتِ تحویل را می‌بیند
  const delivered = await sendTicketReplyToStudent({
    chatId: t.chatId, studentId: t.studentId, name: t.name, reply, priority: t.priority, subject: t.subject,
  }).catch(() => false)
  return { ok: true, delivered: Boolean(delivered) }
}

export async function closeTicket(ticketId: string): Promise<{ ok: boolean; errorFa?: string }> {
  const t = await db.ticket.findUnique({ where: { id: ticketId } })
  if (!t) return { ok: false, errorFa: 'تیکت پیدا نشد' }
  await db.ticket.update({ where: { id: ticketId }, data: { status: 'closed', lastActivityAt: new Date() } })
  // آپدیت بزرگ — بستن از وب هم به شاگرد خبر می‌دهد (قبلاً فقط ربات خبر می‌داد) + ماتریس اعلان شاگرد
  if (t.chatId) {
    const wants = t.studentId ? await studentNotifOnById(t.studentId, 'tickets').catch(() => true) : true
    if (wants) {
      const { sendTelegramHtml } = await import('@/lib/telegram')
      await sendTelegramHtml(
        t.chatId,
        `🎫 تیکت <code>${ticketId.slice(-6)}</code> بسته شد.\nاگر هنوز حل نشده، تیکت تازه بساز. 🌻`
      ).catch(() => {})
    }
  }
  return { ok: true }
}

export function faCount(n: number): string {
  return faDigits(String(n))
}
