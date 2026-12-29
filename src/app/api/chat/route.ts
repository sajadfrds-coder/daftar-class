import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherOnly, teacherContext, canWrite, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { recordChatMessage } from '@/lib/chat-store'
import { sendTelegramMessage, sendTelegramMessagePreview } from '@/lib/telegram'
import { hasYoutubeLink } from '@/lib/youtube'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * چت وب استاد↔شاگرد (دور ۴۵) — سمت استاد.
 *
 * GET  (بدون پارامتر)   → اینباکس: آخرین پیام + نخواندهٔ هر شاگرد
 * GET  ?studentId=       → ۱۰۰ پیام آخر (صعودی) + علامت خواندن استاد
 * POST { studentId, body } → پیام استاد: ثبت + تحویل تلگرام اگر وصل است
 *
 * همان فروشندهٔ ChatMessage چت تلگرامی — رشته‌ی گفتگو در وب و تلگرام یکی است.
 * دور ۸۶ — GET حالا fileId و mime را هم برمی‌گرداند تا رسانه‌های گفتگو
 * (عکس/صدا/فایل — از تلگرام یا پیوستِ چت) در ChatThread دانلود/پخش شوند؛
 * سروِ بایت‌ها از /api/messages/file. ارسالِ فایل از چت: send-file.
 */

const NO_STORE = { 'Cache-Control': 'no-store, private' } as const
const MAX_BODY = 2000

export async function GET(request: Request) {
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const studentId = searchParams.get('studentId')

    // ——— اینباکس: خلاصهٔ گفتگوهای همهٔ شاگردها ———
    if (!studentId) {
      const teacher = await teacherContext(request)
      const students = await db.student.findMany({
        where: {
          archived: false,
          // مالکیت مثل assertOwnedRow: استاد فقط شاگردهای خودش؛ owner همه را
          ...(teacher?.role === 'owner' ? {} : { OR: [{ teacherId: teacher?.id }, { teacherId: null }] }),
        },
        select: { id: true, name: true, level: true },
      })
      const rows = await db.chatMessage.findMany({ orderBy: { createdAt: 'desc' }, take: 600 })
      const byName = new Map(students.map((s) => [s.id, s]))
      const seen = new Set<string>()
      const items: {
        studentId: string
        name: string
        level: string | null
        lastSender: string
        lastBody: string
        lastKind: string
        lastAt: Date
        unread: number
      }[] = []
      const unreadCount = new Map<string, number>()
      for (const m of rows) if (m.sender === 'student' && !m.readByTeacher) {
        unreadCount.set(m.studentId, (unreadCount.get(m.studentId) || 0) + 1)
      }
      for (const m of rows) {
        if (seen.has(m.studentId)) continue
        const st = byName.get(m.studentId)
        if (!st) continue
        seen.add(m.studentId)
        items.push({
          studentId: st.id,
          name: st.name,
          level: st.level,
          lastSender: m.sender,
          lastBody: m.body,
          lastKind: m.kind,
          lastAt: m.createdAt,
          unread: unreadCount.get(st.id) || 0,
        })
      }
      return NextResponse.json({ ok: true, inbox: items }, { headers: NO_STORE })
    }

    // ——— تاریخچهٔ گفتگوی یک شاگرد ———
    const teacher = await teacherContext(request)
    await assertOwnedStudent(teacher, studentId)

    const rows = await db.chatMessage.findMany({
      where: { studentId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    // علامت خواندن: پیام‌های شاگرد که استاد باز کرد → readByTeacher
    const toMark = rows.filter((m) => m.sender === 'student' && !m.readByTeacher).map((m) => m.id)
    if (toMark.length) {
      await db.chatMessage.updateMany({
        where: { id: { in: toMark } },
        data: { readByTeacher: true, readAt: new Date() },
      }).catch(() => {})
      kickSync()
    }

    return NextResponse.json({
      ok: true,
      messages: rows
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
          readByTeacher: m.readByTeacher,
          readByStudent: m.readByStudent,
          // دور ۶۹ — پین/حذف نرم: UI حبابِ «حذف‌شده» را سنگ‌مزار نشان می‌دهد
          // و پین‌ها را در نوار بالای گفتگو جمع می‌کند.
          pinned: m.pinned,
          deletedAt: m.deletedAt,
          at: m.createdAt,
        })),
    }, { headers: NO_STORE })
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
      return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403, headers: NO_STORE })
    }
    const payload = await safeJson<Record<string, any>>(request)
    const studentId = String(payload.studentId || '')
    const text = String(payload.body || '').trim().slice(0, MAX_BODY)
    if (!studentId || !text) {
      return NextResponse.json({ error: 'متن پیام خالی است' }, { status: 400, headers: NO_STORE })
    }
    await assertOwnedStudent(teacher, studentId)

    const student = await db.student.findUnique({
      where: { id: studentId },
      select: { id: true, telegramChatId: true, parentChatId: true, name: true },
    })
    if (!student) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404, headers: NO_STORE })

    // تحویل تلگرام اگر شاگرد وصل است — پیام در وب همیشه دیده می‌شود
    // دور ۵۲: پیام حاوی لینک یوتیوب با پیش‌نمایش می‌رود تا تصویرِ ویدیو
    // زیر پیام بیاید و شاگرد یک‌لمس پخش کند.
    let telegram = false
    if (student.telegramChatId) {
      try {
        telegram = hasYoutubeLink(text)
          ? await sendTelegramMessagePreview(student.telegramChatId, `✉️ ${text}`)
          : await sendTelegramMessage(student.telegramChatId, `✉️ ${text}`)
      } catch { telegram = false }
    }

    const rec = await recordChatMessage({
      studentId,
      sender: 'teacher',
      body: text,
      kind: 'text',
      fromRole: 't',
      delivered: telegram || true,
    })
    if (!rec.ok) return NextResponse.json({ error: 'ثبت پیام ناموفق بود' }, { status: 500, headers: NO_STORE })

    kickSync()

    return NextResponse.json({
      ok: true,
      telegram,
      message: {
        id: rec.id,
        sender: 'teacher',
        body: text,
        kind: 'text',
        readByTeacher: true,
        readByStudent: false,
        at: new Date(),
      },
    }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}
