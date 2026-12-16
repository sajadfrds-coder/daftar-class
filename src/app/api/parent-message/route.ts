import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { errorResponse, HttpError } from '@/lib/rbac'
import { notifyTeacher, escapeTelegramHtml } from '@/lib/telegram'
import { logBotEvent } from '@/lib/bot-stats'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { allowRate, retryAfterSeconds } from '@/lib/rate-limit'
import { safeJson } from '@/lib/request-guard'

/**
 * فاز ۴ — ارتباط والدین با استاد (۱۱۶ + ۱۱۷):
 *  POST { p: parentToken, kind: 'message' | 'meeting', text }
 *  پیام → اعلان تلگرامی استاد + ثبت رویداد
 *  درخواست جلسه → یادآور «جلسه با والدین» برای استاد ساخته می‌شود
 */
export async function POST(request: Request) {
  try {
    await schemaReady
    const body = await safeJson<{ p?: unknown; kind?: unknown; text?: unknown }>(request, 16_000)
    const parentToken = String(body.p || '')
    const kind = body.kind === 'meeting' ? 'meeting' : 'message'
    const text = String(body.text || '').trim()
    if (!text) throw new HttpError(400, 'متن پیام را بنویس')

    // مرحلهٔ ۱ (ضد اسپم): حداکثر ۵ پیام/درخواست جلسه در ۱۰ دقیقه به‌ازای هر لینک والدین
    if (!allowRate(`pm:${parentToken}`, 5, 10 * 60_000)) {
      return NextResponse.json(
        { error: 'پیام‌ها زیاد بود — چند دقیقه دیگر دوباره امتحان کن' },
        { status: 429, headers: { 'retry-after': String(retryAfterSeconds(`pm:${parentToken}`)) } }
      )
    }

    const student = await db.student.findUnique({ where: { parentToken } })
    if (!student) throw new HttpError(404, 'لینک والدین نامعتبر است')

    const teacher = student.teacherId ? await db.teacher.findUnique({ where: { id: student.teacherId } }) : null
    const teacherId = teacher?.id ?? null

    if (kind === 'meeting') {
      await db.teacherTodo.create({
        data: {
          teacherId,
          kind: 'meeting',
          title: `درخواست جلسه از والدین ${student.name}`,
          studentId: student.id,
          note: text.slice(0, 500),
        },
      })
    }

    void notifyTeacher(
      kind === 'meeting'
        ? `👨‍👩‍👧 <b>درخواست جلسه — والدین ${escapeTelegramHtml(student.name)}</b>\n\n${escapeTelegramHtml(text.slice(0, 800))}\n\n📎 در تب «آموزشگاه» بخش یادآورها اضافه شد.`
        : `💬 <b>پیام والدین ${escapeTelegramHtml(student.name)}:</b>\n\n${escapeTelegramHtml(text.slice(0, 1000))}`
    ).catch(() => {})

    await logBotEvent({
      kind: 'info',
      title: kind === 'meeting' ? `درخواست جلسه از والدین ${student.name}` : `پیام والدین ${student.name}`,
      detail: text.slice(0, 200),
    })

    void kickSync()
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
