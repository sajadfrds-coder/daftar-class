import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherOnly, teacherContext, canWrite, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { setChatPin, pinnedChatMessages, softDeleteChatMessage } from '@/lib/chat-pins'
import { kickSync } from '@/lib/sync'
import { safeJson } from '@/lib/request-guard'

/**
 * دور ۶۹ — پین و حذف نرم پیام‌های گفتگو (سمت استاد).
 *
 * POST   { messageId, pinned } → پین/برداشتن پین
 * GET    ?studentId=           → پیام‌های پین‌شدهٔ گفتگو
 * DELETE ?messageId=           → حذف نرم (deletedAt مُهر می‌شود؛ body می‌ماند)
 *
 * مالکیت مثل /api/chat: پیام → شاگردِ صاحبش → assertOwnedStudent.
 */

const NO_STORE = { 'Cache-Control': 'no-store, private' } as const

export async function GET(request: Request) {
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('studentId')
    if (!studentId) {
      return NextResponse.json({ error: 'studentId الزامی است' }, { status: 400, headers: NO_STORE })
    }
    const teacher = await teacherContext(request)
    await assertOwnedStudent(teacher, studentId)
    const pins = await pinnedChatMessages(studentId)
    return NextResponse.json({ ok: true, pins }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    }
    const payload = await safeJson<Record<string, unknown>>(request)
    const messageId = String(payload.messageId || '')
    const pinned = Boolean(payload.pinned)
    if (!messageId) {
      return NextResponse.json({ error: 'messageId الزامی است' }, { status: 400, headers: NO_STORE })
    }
    const msg = await db.chatMessage.findUnique({ where: { id: messageId }, select: { studentId: true } })
    if (!msg) return NextResponse.json({ error: 'پیام پیدا نشد' }, { status: 404, headers: NO_STORE })
    await assertOwnedStudent(teacher, msg.studentId)

    const ok = await setChatPin(messageId, pinned)
    if (!ok) return NextResponse.json({ error: 'ثبت پین ناموفق بود' }, { status: 500, headers: NO_STORE })
    kickSync()
    return NextResponse.json({ ok: true, pinned }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function DELETE(request: Request) {
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    }
    const { searchParams } = new URL(request.url)
    const messageId = searchParams.get('messageId')
    if (!messageId) {
      return NextResponse.json({ error: 'messageId الزامی است' }, { status: 400, headers: NO_STORE })
    }
    const msg = await db.chatMessage.findUnique({ where: { id: messageId }, select: { studentId: true } })
    if (!msg) return NextResponse.json({ error: 'پیام پیدا نشد' }, { status: 404, headers: NO_STORE })
    await assertOwnedStudent(teacher, msg.studentId)

    const ok = await softDeleteChatMessage(messageId, 'teacher')
    if (!ok) return NextResponse.json({ error: 'حذف پیام ناموفق بود' }, { status: 500, headers: NO_STORE })
    kickSync()
    return NextResponse.json({ ok: true, deleted: true }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}
