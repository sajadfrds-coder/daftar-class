import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { teacherContext, HttpError, errorResponse, canWrite, audit, assertOwnedStudent } from '@/lib/rbac'
import { replyTicket, closeTicket, ticketStats } from '@/lib/tickets'
import { schemaReady } from '@/lib/db'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

export const dynamic = 'force-dynamic'

/**
 * GET /api/tickets?status=open — لیست تیکت‌ها برای پنل وب استاد
 * نسخهٔ ۳۲ — تیکت با ماتریس فوریت/اهمیت/موضوع
 */
export async function GET(request: Request) {
  try {
    await schemaReady
    const ctx = await teacherContext(request)
    if (!ctx) return NextResponse.json({ loginRequired: true }, { status: 401 })
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status') || 'all'
    const statusWhere =
      status === 'p1'
        ? { status: { in: ['open', 'answered'] }, priority: 'P1' }
        : status === 'all'
          ? {}
          : { status }
    // اپدیت فوق‌سنگین — مالکیت‌سنجی دید: قبلاً GET تیکت‌های همهٔ استادها را
    // به هر استادِ واردشده نشان می‌داد؛ حالا استادِ غیرِ owner فقط تیکت‌های
    // شاگردهای خودش را می‌بیند (owner همه را)
    const ownedIds = ctx.role === 'owner' ? null : (
      await db.student.findMany({
        where: { OR: [{ teacherId: ctx.id }, { teacherId: null }] },
        select: { id: true },
      })
    )?.map((s) => s.id)
    const where = ownedIds ? { ...statusWhere, studentId: { in: ownedIds } } : statusWhere
    const [items, st] = await Promise.all([
      db.ticket.findMany({
        where,
        orderBy: [{ priority: 'asc' }, { lastActivityAt: 'desc' }],
        take: 60,
      }),
      ticketStats(ownedIds),
    ])
    return NextResponse.json({ items, stats: st })
  } catch (e) {
    return errorResponse(e)
  }
}

/**
 * POST /api/tickets — { action: 'reply' | 'close' | 'reopen', id, reply? }
 */
export async function POST(request: Request) {
  try {
    await schemaReady
    const ctx = await teacherContext(request)
    if (!ctx) return NextResponse.json({ loginRequired: true }, { status: 401 })
    if (!canWrite(ctx.role)) throw new HttpError(403, 'فقط استاد با دسترسی نوشتن می‌تواند تیکت را پاسخ/ببندد')
    const body = (await safeJson<Record<string, any>>(request).catch(() => ({}))) as {
      action?: string
      id?: string
      reply?: string
    }
    const id = String(body.id || '')
    if (body.action === 'reply') {
      const text = String(body.reply || '').trim()
      if (!text) throw new HttpError(400, 'متن پاسخ را بنویس')
      const t = await db.ticket.findUnique({ where: { id } })
      if (!t) throw new HttpError(404, 'تیکت پیدا نشد')
      // اپدیت فوق‌سنگین — تیکتِ شاگردِ استادِ دیگر قابل پاسخ نیست؛
      // تیکتِ بی‌شاگرد (نادر/یتیم) فقط در اختیار owner
      if (t.studentId) await assertOwnedStudent(ctx, t.studentId)
      else if (ctx.role !== 'owner') throw new HttpError(404, 'تیکت پیدا نشد')
      const r = await replyTicket(id, text)
      if (!r.ok) throw new HttpError(500, r.errorFa || 'پاسخ ثبت نشد')
      await audit({ actor: ctx, action: 'ticket_reply', entity: 'Ticket', entityId: id, detail: `پاسخ به تیکت ${id.slice(-6)}` })
      return NextResponse.json({ ok: true })
    }
    if (body.action === 'close') {
      const t = await db.ticket.findUnique({ where: { id }, select: { studentId: true } })
      if (!t) throw new HttpError(404, 'تیکت پیدا نشد')
      if (t.studentId) await assertOwnedStudent(ctx, t.studentId)
      else if (ctx.role !== 'owner') throw new HttpError(404, 'تیکت پیدا نشد')
      const r = await closeTicket(id)
      if (!r.ok) throw new HttpError(404, r.errorFa || 'تیکت پیدا نشد')
      await audit({ actor: ctx, action: 'ticket_close', entity: 'Ticket', entityId: id, detail: `بستن تیکت ${id.slice(-6)}` })
      return NextResponse.json({ ok: true })
    }
    if (body.action === 'reopen') {
      const t = await db.ticket.findUnique({ where: { id } })
      if (!t) throw new HttpError(404, 'تیکت پیدا نشد')
      if (t.studentId) await assertOwnedStudent(ctx, t.studentId)
      else if (ctx.role !== 'owner') throw new HttpError(404, 'تیکت پیدا نشد')
      await db.ticket.update({ where: { id }, data: { status: 'open', lastActivityAt: new Date() } })
      // آپدیت بزرگ — بازگشایی هم مثل پاسخ/بستن ردِ ممیزی می‌گیرد
      await audit({ actor: ctx, action: 'ticket_reopen', entity: 'Ticket', entityId: id, detail: `بازگشایی تیکت ${id.slice(-6)}` })
      return NextResponse.json({ ok: true })
    }
    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
