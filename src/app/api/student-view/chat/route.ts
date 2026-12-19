import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'
import { getTelegram, sendTelegramMessage } from '@/lib/telegram'
import { sendPushToTeachers } from '@/lib/push'
import { kickSync } from '@/lib/sync'
import { recordChatMessage } from '@/lib/chat-store'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON
import { HttpError } from '@/lib/rbac'

/**
 * چت وب شاگرد↔استاد (دور ۴۵) — روی همان فروشندهٔ ChatMessage که چت
 * تلگرامی استفاده می‌کند؛ یعنی پیام‌های تلگرام و وب در یک رشته‌اند و
 * از هر دو سمت دیده می‌شوند.
 *
 * GET  ?s=token      → ۶۰ پیام آخر + نام استاد + رسید خواندن شاگرد
 * POST {token, body} → پیام شاگرد + اعلان استاد (پوش مرورگر + تلگرام)
 */

/** پاسخ این مسیر شخصیِ شاگرد است (توکن در بدنه/URL) — هرگز کش نشود */
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const
const MAX_BODY = 2000

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    if (!token) return NextResponse.json({ error: 'لینک نامعتبر است' }, { status: 400, headers: NO_STORE })

    const student = await db.student.findUnique({
      where: { token },
      select: { id: true, name: true, teacherId: true },
    })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })

    const [rows, teacherName] = await Promise.all([
      db.chatMessage.findMany({
        where: { studentId: student.id },
        orderBy: { createdAt: 'desc' },
        take: 60,
      }),
      getTeacherName().catch(() => 'استاد'),
    ])

    // رسید خواندن: پیام‌های استاد که شاگرد در وب دید → readByStudent
    const nowUnread = rows.filter((m) => m.sender === 'teacher' && !m.readByStudent).map((m) => m.id)
    if (nowUnread.length) {
      await db.chatMessage.updateMany({
        where: { id: { in: nowUnread } },
        data: { readByStudent: true, readAt: new Date() },
      }).catch(() => {})
    }

    return NextResponse.json({
      ok: true,
      teacherName,
      messages: rows
        .slice()
        .reverse()
        .map((m) => ({
          id: m.id,
          sender: m.sender,
          body: m.body,
          kind: m.kind,
          fileName: m.fileName,
          readByTeacher: m.readByTeacher,
          readByStudent: m.readByStudent,
          at: m.createdAt,
        })),
    }, { headers: NO_STORE })
  } catch (e) {
    return NextResponse.json({ error: 'خطای سرور' }, { status: 500, headers: NO_STORE })
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    // دور ۴۹ — سقف بدنهٔ JSON؛ بدنهٔ خراب/خالی مثل قبل به اعتبارسنجیِ زیر برمی‌گردد (۴۰۰)
    let body: Record<string, any>
    try {
      body = await safeJson(request)
    } catch (e) {
      if (e instanceof HttpError && e.status !== 400) throw e
      body = {}
    }
    const token = String(body.token || '')
    const text = String(body.body || '').trim().slice(0, MAX_BODY)
    if (!token || !text) {
      return NextResponse.json({ error: 'متن پیام خالی است' }, { status: 400, headers: NO_STORE })
    }

    const student = await db.student.findUnique({
      where: { token },
      select: { id: true, name: true, teacherId: true },
    })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })

    // ضداسپم ساده: بیش از ۱۲ پیام در یک دقیقه از این شاگرد رد می‌شود
    const since = new Date(Date.now() - 60_000)
    const recent = await db.chatMessage.count({
      where: { studentId: student.id, sender: 'student', createdAt: { gte: since } },
    })
    if (recent >= 12) {
      return NextResponse.json({ error: 'کمی صبر کن و بعد دوباره بفرست' }, { status: 429, headers: NO_STORE })
    }

    const rec = await recordChatMessage({
      studentId: student.id,
      sender: 'student',
      body: text,
      kind: 'text',
      fromRole: 's',
      delivered: true,
    })
    if (!rec.ok) return NextResponse.json({ error: 'ثبت پیام ناموفق بود' }, { status: 500, headers: NO_STORE })

    // اعلان استاد: پوش مرورگر + (اگر استاد ربات را استارت زده) تلگرام
    void sendPushToTeachers(
      { title: `💬 پیام از ${student.name}`, body: text.slice(0, 90), url: '/?tab=students' },
      student.teacherId,
    ).catch(() => {})
    void (async () => {
      try {
        const tg = await getTelegram()
        if (tg?.teacherChatId) {
          await sendTelegramMessage(
            tg.teacherChatId,
            `💬 ${student.name} (از صفحهٔ وب):\n\n${text.slice(0, 600)}`,
          )
        }
      } catch { /* اعلان اختیاری است — پیام در اینباکس وب می‌ماند */ }
    })()

    void kickSync()

    return NextResponse.json({
      ok: true,
      message: { id: rec.id, sender: 'student', body: text, kind: 'text', readByTeacher: false, at: new Date() },
    }, { headers: NO_STORE })
  } catch (e) {
    // دور ۴۹ — سقفِ بدنه پیامِ خطای خودش را دارد (۴۱۳)، نه ۵۰۰
    if (e instanceof HttpError) {
      return NextResponse.json({ error: e.message }, { status: e.status, headers: NO_STORE })
    }
    return NextResponse.json({ error: 'خطای سرور' }, { status: 500, headers: NO_STORE })
  }
}
