import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { currentTeacher } from '@/lib/teachers'
import { sendScheduledMessages } from '@/lib/telegram'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * پیام‌های زمان‌دار استاد (۵۶):
 *  GET    → فهرست پیام‌های در انتظار و ارسال‌شدهٔ اخیر
 *  POST   → ثبت پیام زمان‌دار { subject?, text, at, target: all|student|level, studentId?, level? }
 *  DELETE → لغو پیام در انتظار (?id=)
 * زمان‌بند هر ۵ دقیقه سررسیده‌ها را ارسال می‌کند.
 */
export async function GET(request: Request) {
  try {
    const teacher = await currentTeacher(request).catch(() => null)
    if (!teacher) return NextResponse.json({ error: 'دسترسی استاد لازم است' }, { status: 401 })
    const pending = await db.scheduledMessage.findMany({
      where: { sentAt: null },
      orderBy: { at: 'asc' },
      take: 30,
    })
    const sent = await db.scheduledMessage.findMany({
      where: { sentAt: { not: null } },
      orderBy: { sentAt: 'desc' },
      take: 15,
    })
    const dto = (m: typeof pending[number]) => ({
      id: m.id,
      subject: m.subject,
      text: m.text.slice(0, 200),
      at: m.at.toISOString(),
      target: m.target,
      studentId: m.studentId,
      level: m.level,
      sentAt: m.sentAt?.toISOString() ?? null,
      sentCount: m.sentCount,
    })
    return NextResponse.json({ pending: pending.map(dto), sent: sent.map(dto) })
  } catch (e) {
    console.error('GET /api/telegram/schedule error', e)
    return NextResponse.json({ error: 'خطا در دریافت پیام‌های زمان‌دار' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const teacher = await currentTeacher(request).catch(() => null)
    if (!teacher) return NextResponse.json({ error: 'دسترسی استاد لازم است' }, { status: 401 })
    const body = await safeJson<Record<string, any>>(request)

    const text = String(body.text || '').trim()
    if (!text) return NextResponse.json({ error: 'متن پیام را بنویس' }, { status: 400 })
    const at = new Date(body.at)
    if (isNaN(at.getTime()) || at.getTime() < Date.now() - 60_000) {
      return NextResponse.json({ error: 'زمان ارسال باید آینده باشد' }, { status: 400 })
    }

    const target = ['all', 'student', 'level'].includes(String(body.target)) ? String(body.target) : 'all'
    let studentId: string | null = null
    if (target === 'student') {
      studentId = String(body.studentId || '')
      const s = await db.student.findUnique({ where: { id: studentId } })
      if (!s) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
      // مرحلهٔ ۱۰ ممیزی (P1) — زمان‌بندیِ پیام برای شاگردِ استادِ دیگر → 404
      if (s.teacherId && s.teacherId !== teacher?.id && teacher?.role !== 'owner')
        return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
      if (!s.telegramChatId) return NextResponse.json({ error: 'شناسهٔ تلگرام این شاگرد ثبت نشده است' }, { status: 400 })
    }

    const created = await db.scheduledMessage.create({
      data: {
        subject: body.subject ? String(body.subject).trim().slice(0, 120) : null,
        text: text.slice(0, 2000),
        at,
        target,
        studentId,
        level: target === 'level' ? String(body.level || '').trim().slice(0, 40) || null : null,
      },
    })
    return NextResponse.json({ ok: true, id: created.id })
  } catch (e) {
    console.error('POST /api/telegram/schedule error', e)
    return NextResponse.json({ error: 'ثبت پیام زمان‌دار ناموفق بود' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const teacher = await currentTeacher(request).catch(() => null)
    if (!teacher) return NextResponse.json({ error: 'دسترسی استاد لازم است' }, { status: 401 })
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id') || ''
    const msg = await db.scheduledMessage.findUnique({ where: { id } })
    if (!msg) return NextResponse.json({ error: 'پیام پیدا نشد' }, { status: 404 })
    if (msg.sentAt) return NextResponse.json({ error: 'این پیام ارسال شده است' }, { status: 400 })
    await entomb('scheduled', [id])
    await db.scheduledMessage.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('DELETE /api/telegram/schedule error', e)
    return NextResponse.json({ error: 'لغو پیام ناموفق بود' }, { status: 500 })
  }
}
