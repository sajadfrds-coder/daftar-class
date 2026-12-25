import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherOnly, teacherContext, canWrite, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { safeJson } from '@/lib/request-guard' // دور ۴۹ — سقف بدنهٔ JSON
import { kickSync } from '@/lib/sync' // سینک فوری پس از نوشتن پنل
import { recordChatMessage } from '@/lib/chat-store'
import { notifyNewChatMessage } from '@/lib/bot-message-handler'

export const dynamic = 'force-dynamic'

/**
 * POST /api/messages/send — ارسال پیام چت (دور ۷۰: پیام‌رسانی فوق‌قوی)
 *
 * استاد:  { studentId, body, replyToId?, priority?, ticketId? }
 * شاگرد:  { token, body, replyToId? }   ← لینک/توکن پنل شخصی
 *
 * رفتار:
 *  • ثبت در همان رشتهٔ ChatMessage چت تلگرام/وب — بدون رشتهٔ موازی
 *  • ریپلای تو در تو (replyToId) — پیام مبنا باید به همین گفتگو تعلق داشته باشد
 *  • اولویت پیام: low | normal | high | urgent (پیش‌فرض normal)
 *  • اتصال به تیکت (ticketId) — پیام در رشتهٔ گفتگوی تیکت هم می‌نشیند
 *  • اعلان تلگرامیِ طرف مقابل «جداکننده» است: شکستش هرگز ارسال را نمی‌شکند
 */
const NO_STORE = { 'Cache-Control': 'no-store, private' } as const
const MAX_BODY = 2000
const PRIORITIES = new Set(['low', 'normal', 'high', 'urgent'])

export async function POST(request: Request) {
  try {
    await schemaReady
    const payload = await safeJson<Record<string, any>>(request)
    const body = String(payload.body || '').trim().slice(0, MAX_BODY)
    if (!body) {
      return NextResponse.json({ error: 'متن پیام خالی است' }, { status: 400, headers: NO_STORE })
    }
    const replyToId = payload.replyToId ? String(payload.replyToId) : null
    const rawPriority = String(payload.priority || '')
    const priority: 'low' | 'normal' | 'high' | 'urgent' = PRIORITIES.has(rawPriority)
      ? (rawPriority as 'low' | 'normal' | 'high' | 'urgent')
      : 'normal'
    const ticketId = payload.ticketId ? String(payload.ticketId) : null

    // ——— پیام مبنا (اگر ریپلای است) — پایین‌تر تعلقش به گفتگو چک می‌شود ———
    let replyCtx: { id: string; sender: string; body: string } | null = null
    if (replyToId) {
      const src = await db.chatMessage.findUnique({
        where: { id: replyToId },
        select: { id: true, sender: true, body: true, studentId: true },
      })
      if (!src) {
        return NextResponse.json({ error: 'پیام مبنا پیدا نشد' }, { status: 404, headers: NO_STORE })
      }
      replyCtx = { id: src.id, sender: src.sender, body: src.body }
    }

    // ——— اعتبارسنجی تیکت (اگر داده شده) ———
    if (ticketId) {
      const t = await db.ticket.findUnique({ where: { id: ticketId }, select: { id: true } })
      if (!t) {
        return NextResponse.json({ error: 'تیکت پیدا نشد' }, { status: 404, headers: NO_STORE })
      }
    }

    // ————————— مسیر شاگرد (توکن پنل شخصی — لینک ?s=…) —————————
    const token = String(payload.token || new URL(request.url).searchParams.get('s') || '')
    if (token && !payload.studentId) {
      const student = await db.student.findUnique({
        where: { token },
        select: { id: true, name: true, archived: true },
      })
      if (!student || student.archived) {
        return NextResponse.json({ error: 'لینک پیام معتبر نیست' }, { status: 404, headers: NO_STORE })
      }
      if (replyCtx) {
        const src = await db.chatMessage.findUnique({ where: { id: replyCtx.id }, select: { studentId: true } })
        if (!src || src.studentId !== student.id) {
          return NextResponse.json({ error: 'پیام مبنا به گفتگوی شما تعلق ندارد' }, { status: 400, headers: NO_STORE })
        }
      }
      const rec = await recordChatMessage({
        studentId: student.id,
        sender: 'student',
        body,
        kind: 'text',
        fromRole: 's',
        replyToId,
        priority,
        ticketId,
      })
      if (!rec.ok) {
        return NextResponse.json({ error: 'ثبت پیام ناموفق بود' }, { status: 500, headers: NO_STORE })
      }
      // اعلان فعالانه به استاد — جداکننده: شکستش پیام را نمی‌شکند
      const notified = await notifyNewChatMessage({
        to: 'teacher',
        studentId: student.id,
        body,
        replyToBody: replyCtx?.body ?? null,
        priority,
      })
      void kickSync()
      return NextResponse.json(
        {
          ok: true,
          notified,
          message: {
            id: rec.id,
            sender: 'student',
            body,
            kind: 'text',
            priority,
            status: 'sent',
            ticketId,
            replyToId,
            readByTeacher: false,
            readByStudent: true,
            at: new Date().toISOString(),
          },
        },
        { headers: NO_STORE }
      )
    }

    // ————————— مسیر استاد —————————
    const deny = await teacherOnly(request)
    if (deny) return deny
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403, headers: NO_STORE })
    }
    const studentId = String(payload.studentId || '')
    if (!studentId) {
      return NextResponse.json({ error: 'شاگرد را انتخاب کن' }, { status: 400, headers: NO_STORE })
    }
    await assertOwnedStudent(teacher, studentId)

    const student = await db.student.findUnique({
      where: { id: studentId },
      select: { id: true, name: true },
    })
    if (!student) {
      return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404, headers: NO_STORE })
    }
    if (replyCtx) {
      const src = await db.chatMessage.findUnique({ where: { id: replyCtx.id }, select: { studentId: true } })
      if (!src || src.studentId !== studentId) {
        return NextResponse.json({ error: 'پیام مبنا به گفتگوی این شاگرد تعلق ندارد' }, { status: 400, headers: NO_STORE })
      }
    }

    const rec = await recordChatMessage({
      studentId,
      sender: 'teacher',
      body,
      kind: 'text',
      fromRole: 't',
      replyToId,
      priority,
      ticketId,
    })
    if (!rec.ok) {
      return NextResponse.json({ error: 'ثبت پیام ناموفق بود' }, { status: 500, headers: NO_STORE })
    }

    // اعلان فعالانه به شاگرد (تلگرامش را اگر وصل است) — جداکننده
    const notified = await notifyNewChatMessage({
      to: 'student',
      studentId,
      body,
      replyToBody: replyCtx?.body ?? null,
      priority,
    })

    void kickSync()
    return NextResponse.json(
      {
        ok: true,
        notified,
        message: {
          id: rec.id,
          sender: 'teacher',
          body,
          kind: 'text',
          priority,
          status: 'sent',
          ticketId,
          replyToId,
          readByTeacher: true,
          readByStudent: false,
          at: new Date().toISOString(),
        },
      },
      { headers: NO_STORE }
    )
  } catch (e) {
    return errorResponse(e)
  }
}
