import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherOnly, teacherContext, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { markStudentThreadRead } from '@/lib/chat-store'
import { kickSync } from '@/lib/sync'

export const dynamic = 'force-dynamic'

/**
 * GET /api/messages/list — فهرست پیام‌های گفتگو (دور ۷۰: پیام‌رسانی فوق‌قوی)
 *
 * استاد:  ?studentId=…  (اینباکس بدون studentId از /api/chat گرفته می‌شود)
 * شاگرد:  ?token=… یا ?s=…  (پنل شخصی)
 *
 * پارامترها:
 *  • cursor   → صفحه‌بندیِ مکان‌نما (createdAt|id) — پیام‌های قدیمی‌تر
 *  • limit    → ۱ تا ۱۰۰ (پیش‌فرض ۴۰)
 *  • ticketId → فقط پیام‌های وصل به این تیکت (فیلتر تیکت)
 *  • priority → low|normal|high|urgent
 *  • status   → sent|read|archived
 *  • markRead → پیش‌فرض 1 (بازکردن گفتگو = خواندن) — 0 یعنی فقط خواندنِ خاموش
 *
 * خروجی: پیام‌ها کهنه→تازه با زمینهٔ ریپلای (replyTo)، رسید ✓/✓✓
 * (readByTeacher/readByStudent)، اولویت/وضعیت/تیکت + nextCursor + unread.
 * دور ۸۶ — fileId و mime هم برمی‌گردند تا حبابِ پیوست (عکس/پخش‌کنندهٔ صدا/
 * کارتِ فایل) در چتِ دو سو رندر شود؛ دانلود از /api/messages/file.
 */
const NO_STORE = { 'Cache-Control': 'no-store, private' } as const
const PRIORITIES = new Set(['low', 'normal', 'high', 'urgent'])
const STATUSES = new Set(['sent', 'read', 'archived'])

function parseCursor(raw: string | null): { createdAt: Date; id: string } | null {
  if (!raw) return null
  const [iso, id] = raw.split('|')
  if (!iso || !id) return null
  const d = new Date(iso)
  if (isNaN(d.getTime())) return null
  return { createdAt: d, id }
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = String(searchParams.get('token') || searchParams.get('s') || '')
    const studentIdParam = String(searchParams.get('studentId') || '')
    const ticketId = String(searchParams.get('ticketId') || '') || null
    const priority = PRIORITIES.has(String(searchParams.get('priority') || '')) ? String(searchParams.get('priority')) : null
    const status = STATUSES.has(String(searchParams.get('status') || '')) ? String(searchParams.get('status')) : null
    const limit = Math.min(100, Math.max(1, parseInt(String(searchParams.get('limit') || '40'), 10) || 40))
    const markRead = String(searchParams.get('markRead') || '1') !== '0'
    const cursor = parseCursor(searchParams.get('cursor'))

    let studentId = studentIdParam
    let viewer: 'teacher' | 'student' = 'teacher'

    // ——— مسیر شاگرد (توکن پنل شخصی) ———
    if (token && !studentIdParam) {
      const student = await db.student.findUnique({
        where: { token },
        select: { id: true, name: true, archived: true },
      })
      if (!student || student.archived) {
        return NextResponse.json({ error: 'لینک پیام معتبر نیست' }, { status: 404, headers: NO_STORE })
      }
      studentId = student.id
      viewer = 'student'
    } else {
      // ——— مسیر استاد ———
      const deny = await teacherOnly(request)
      if (deny) return deny
      const teacher = await teacherContext(request)
      await assertOwnedStudent(teacher, studentId)
    }

    // ——— فیلترها + صفحه‌بندی مکان‌نما (tie-breaker: createdAt سپس id — الگوی دور ۴۰) ———
    const where: Record<string, unknown> = { studentId }
    if (ticketId) where.ticketId = ticketId
    if (priority) where.priority = priority
    if (status) where.status = status
    if (cursor) {
      where.OR = [
        { createdAt: { lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { lt: cursor.id } },
      ]
    }

    const rows = await db.chatMessage.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        sender: true,
        body: true,
        kind: true,
        fileName: true,
        // دور ۸۶ — پیوستِ گفتگو: کلیدِ ذخیره + MIME واقعی (حبابِ درست)
        fileId: true,
        mime: true,
        priority: true,
        status: true,
        ticketId: true,
        replyToId: true,
        replyTo: { select: { id: true, sender: true, body: true, kind: true } },
        readByTeacher: true,
        readByStudent: true,
        delivered: true,
        createdAt: true,
      },
    })

    const hasMore = rows.length > limit
    const page = hasMore ? rows.slice(0, limit) : rows
    const oldest = page[page.length - 1]
    const nextCursor = hasMore && oldest ? `${oldest.createdAt.toISOString()}|${oldest.id}` : null

    // ——— بازکردن گفتگو = خواندن (idempotent — الگوی /api/chat) ———
    if (markRead) {
      if (viewer === 'teacher') {
        await markStudentThreadRead(studentId)
      } else {
        await db.chatMessage
          .updateMany({
            where: { studentId, sender: 'teacher', readByStudent: false },
            data: { readByStudent: true },
          })
          .catch(() => {})
      }
    }

    // ——— شمارندهٔ نخواندهٔ سمت بیننده ———
    const unread =
      viewer === 'teacher'
        ? await db.chatMessage.count({ where: { studentId, sender: 'student', readByTeacher: false } })
        : await db.chatMessage.count({ where: { studentId, sender: 'teacher', readByStudent: false } })

    void kickSync()

    return NextResponse.json(
      {
        ok: true,
        viewer,
        unread,
        nextCursor,
        hasMore,
        // کهنه→تازه برای نمایش پیوستهٔ گفتگو
        messages: page
          .slice()
          .reverse()
          .map((m) => ({
            id: m.id,
            sender: m.sender,
            body: m.body,
            kind: m.kind,
            fileName: m.fileName,
            // دور ۸۶ — پیوستِ گفتگو (null یعنی پیام متنی/رسانهٔ بدون فایل)
            fileId: m.fileId,
            mime: m.mime,
            priority: m.priority,
            status: m.status,
            ticketId: m.ticketId,
            replyToId: m.replyToId,
            replyTo: m.replyTo,
            readByTeacher: m.readByTeacher,
            readByStudent: m.readByStudent,
            delivered: m.delivered,
            at: m.createdAt,
          })),
      },
      { headers: NO_STORE }
    )
  } catch (e) {
    return errorResponse(e)
  }
}
