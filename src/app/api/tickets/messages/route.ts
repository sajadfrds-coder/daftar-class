import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherContext, teacherOnly, canWrite, assertOwnedStudent, errorResponse, audit, HttpError } from '@/lib/rbac'
import { safeJson } from '@/lib/request-guard' // دور ۴۹ — سقف بدنهٔ JSON
import { kickSync } from '@/lib/sync'
import { createTicket, shortId, subjectFa, PRIORITY_FA } from '@/lib/tickets'
import { escapeTelegramHtml, sendTelegramHtml } from '@/lib/telegram'

export const dynamic = 'force-dynamic'

/**
 * ————————————————————————————————————————————————
 *  /api/tickets/messages — دور ۷۰: تیکت × گفتگو یکپارچه
 * ————————————————————————————————————————————————
 *
 * GET  ?ticketId=…              → تیکت + رشتهٔ پیام‌های وصل به آن
 * POST { action: 'create', … }  → تیکت تازه (اختیاری از دلِ یک پیام چت)
 * POST { action: 'link', … }    → وصل‌کردن یک پیام چت به تیکتِ موجود
 * POST { action: 'unlink', … }  → جداکردن پیام از تیکت
 *
 * اصول:
 *  • اولویت از همان ماتریس فوریت×اهمیت هستهٔ تیکت (P1..P4)
 *  • پیام مبنا (fromMessageId) باید به گفتگوی همان شاگرد تعلق داشته باشد
 *  • خبرِ ساخت تیکت به تلگرام شاگرد می‌رود — جداکننده: شکستش ثبت را نمی‌شکند
 */
const NO_STORE = { 'Cache-Control': 'no-store, private' } as const

const SUBJECTS = new Set(['class', 'homework', 'finance', 'technical', 'suggestion', 'other'])
const URGENCIES = new Set(['low', 'normal', 'high', 'urgent'])
const IMPORTANCES = new Set(['low', 'medium', 'high'])

/** گیت مالکیت تیکت — تیکتِ شاگردِ استادِ دیگر 404؛ تیکتِ یتیم فقط owner */
async function assertOwnedTicket(
  ctx: { id: string; role?: string | null },
  ticketId: string
): Promise<{ id: string; studentId: string | null; subject: string; status: string; priority: string }> {
  const t = await db.ticket.findUnique({ where: { id: ticketId } })
  if (!t) throw new HttpError(404, 'تیکت پیدا نشد')
  if (t.studentId) await assertOwnedStudent(ctx, t.studentId)
  else if (ctx.role !== 'owner') throw new HttpError(404, 'تیکت پیدا نشد')
  return t
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const deny = await teacherOnly(request)
    if (deny) return deny
    const ctx = await teacherContext(request)
    const { searchParams } = new URL(request.url)
    const ticketId = String(searchParams.get('ticketId') || '')
    if (!ticketId) {
      return NextResponse.json({ error: 'شناسهٔ تیکت لازم است' }, { status: 400, headers: NO_STORE })
    }
    const ticket = await assertOwnedTicket(ctx, ticketId)

    // رشتهٔ گفتگوی وصل به تیکت — کهنه→تازه با زمینهٔ ریپلای
    const messages = await db.chatMessage.findMany({
      where: { ticketId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
      select: {
        id: true, sender: true, body: true, kind: true, priority: true, status: true,
        ticketId: true, replyToId: true,
        replyTo: { select: { id: true, sender: true, body: true, kind: true } },
        readByTeacher: true, readByStudent: true, createdAt: true,
      },
    })
    return NextResponse.json({ ok: true, ticket, messages }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    const deny = await teacherOnly(request)
    if (deny) return deny
    const ctx = await teacherContext(request)
    if (!canWrite(ctx.role)) throw new HttpError(403, 'فقط استاد با دسترسی نوشتن می‌تواند تیکت را مدیریت کند')
    const body = (await safeJson<Record<string, any>>(request).catch(() => ({}))) as {
      action?: string
      ticketId?: string
      messageId?: string
      studentId?: string
      subject?: string
      urgency?: string
      importance?: string
      message?: string
      fromMessageId?: string
    }

    // ————————— link: وصل‌کردن پیام چت به تیکت موجود —————————
    if (body.action === 'link') {
      const ticketId = String(body.ticketId || '')
      const messageId = String(body.messageId || '')
      if (!ticketId || !messageId) throw new HttpError(400, 'شناسهٔ تیکت و پیام لازم است')
      const ticket = await assertOwnedTicket(ctx, ticketId)
      const msg = await db.chatMessage.findUnique({ where: { id: messageId }, select: { id: true, studentId: true, ticketId: true } })
      if (!msg) throw new HttpError(404, 'پیام پیدا نشد')
      // پیام باید به گفتگوی شاگردِ صاحب تیکت تعلق داشته باشد (تیکتِ بی‌شاگرد: هر پیامی از هر شاگرد ممنوع)
      if (!ticket.studentId || msg.studentId !== ticket.studentId) {
        throw new HttpError(400, 'این پیام به گفتگوی شاگردِ صاحب تیکت تعلق ندارد')
      }
      await db.chatMessage.update({ where: { id: messageId }, data: { ticketId } })
      await audit({ actor: ctx, action: 'ticket_link_message', entity: 'Ticket', entityId: ticketId, detail: `پیام ${shortId(messageId)} به تیکت ${shortId(ticketId)} وصل شد` })
      void kickSync()
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ————————— unlink: جداکردن پیام از تیکت —————————
    if (body.action === 'unlink') {
      const messageId = String(body.messageId || '')
      if (!messageId) throw new HttpError(400, 'شناسهٔ پیام لازم است')
      const msg = await db.chatMessage.findUnique({ where: { id: messageId }, select: { id: true, studentId: true, ticketId: true } })
      if (!msg) throw new HttpError(404, 'پیام پیدا نشد')
      if (msg.ticketId) await assertOwnedTicket(ctx, msg.ticketId)
      await db.chatMessage.update({ where: { id: messageId }, data: { ticketId: null } })
      await audit({ actor: ctx, action: 'ticket_unlink_message', entity: 'Ticket', entityId: msg.ticketId, detail: `پیام ${shortId(messageId)} از تیکت جدا شد` })
      void kickSync()
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // ————————— create: تیکت تازه (اختیاری از دلِ یک پیام چت) —————————
    if (body.action === 'create') {
      const studentId = String(body.studentId || '')
      const subject = SUBJECTS.has(String(body.subject || '')) ? String(body.subject) : 'other'
      const urgency = URGENCIES.has(String(body.urgency || '')) ? String(body.urgency) : 'normal'
      const importance = IMPORTANCES.has(String(body.importance || '')) ? String(body.importance) : 'medium'
      const message = String(body.message || '').trim()
      const fromMessageId = body.fromMessageId ? String(body.fromMessageId) : null
      if (!studentId) throw new HttpError(400, 'شاگرد را انتخاب کن')
      if (!message) throw new HttpError(400, 'متن تیکت را بنویس')
      await assertOwnedStudent(ctx, studentId)

      // پیام مبنا (اگر هست) باید به همین گفتگو تعلق داشته باشد
      if (fromMessageId) {
        const src = await db.chatMessage.findUnique({ where: { id: fromMessageId }, select: { id: true, studentId: true } })
        if (!src || src.studentId !== studentId) {
          throw new HttpError(400, 'پیام مبنا به گفتگوی این شاگرد تعلق ندارد')
        }
      }

      const student = await db.student.findUnique({
        where: { id: studentId },
        select: { id: true, name: true, telegramChatId: true },
      })
      if (!student) throw new HttpError(404, 'شاگرد پیدا نشد')

      // ساخت با همان ماتریس اولویتِ هستهٔ تیکت (نسخهٔ ۵۶)
      const ticket = await createTicket({
        studentId: student.id,
        chatId: student.telegramChatId,
        name: student.name,
        subject: subject as 'class' | 'homework' | 'finance' | 'technical' | 'suggestion' | 'other',
        urgency: urgency as 'low' | 'normal' | 'high' | 'urgent',
        importance: importance as 'low' | 'medium' | 'high',
        message,
      })

      // پیام مبنا به تیکت وصل می‌شود تا رشتهٔ گفتگوی تیکت از همین‌جا شکل بگیرد
      if (fromMessageId) {
        await db.chatMessage.update({ where: { id: fromMessageId }, data: { ticketId: ticket.id } }).catch(() => {})
      }

      // خبر به شاگرد (تلگرامش را اگر وصل است) — جداکننده: شکستش ثبت را نمی‌شکند
      let notified = false
      if (student.telegramChatId) {
        const r = await sendTelegramHtml(
          student.telegramChatId,
          [
            `🎫 <b>تیکت تازه برایت ثبت شد</b> (${PRIORITY_FA[ticket.priority as keyof typeof PRIORITY_FA] || ticket.priority})`,
            `موضوع: <b>${subjectFa(ticket.subject)}</b>`,
            '',
            escapeTelegramHtml(ticket.message.slice(0, 800)),
            '',
            `کد پیگیری: <code>${shortId(ticket.id)}</code> — پاسخ استاد همین‌جا می‌رسد. 🌻`,
          ].join('\n')
        ).catch(() => null)
        notified = Boolean(r?.ok)
      }

      await audit({ actor: ctx, action: 'ticket_create_from_chat', entity: 'Ticket', entityId: ticket.id, detail: `تیکت ${shortId(ticket.id)} (${ticket.priority}) از پنل پیام‌ها ساخته شد` })
      void kickSync()
      return NextResponse.json({ ok: true, ticket, notified }, { headers: NO_STORE })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
