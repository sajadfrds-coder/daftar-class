import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { formatJalaliLong } from '@/lib/jalali'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const studentId = String(body.studentId || '')
    const durationMin = parseInt(String(body.durationMin), 10)
    const topics = String(body.topics || '').trim()
    const date = body.date ? new Date(body.date) : new Date()

    if (!studentId) return NextResponse.json({ error: 'شاگرد را انتخاب کن' }, { status: 400 })
    if (!durationMin || durationMin < 5 || durationMin > 600)
      return NextResponse.json({ error: 'مدت کلاس معتبر نیست' }, { status: 400 })
    if (!topics) return NextResponse.json({ error: 'موارد تدریس‌شده را بنویس' }, { status: 400 })
    if (isNaN(date.getTime())) return NextResponse.json({ error: 'تاریخ معتبر نیست' }, { status: 400 })

    // وضعیت جلسه: برگزار (پیش‌فرض) | لغو | جبرانی
    const validStatuses = ['held', 'canceled', 'makeup']
    const status = body.status && validStatuses.includes(String(body.status)) ? String(body.status) : 'held'

    const session = await db.session.create({
      data: {
        studentId,
        date,
        durationMin,
        topics,
        notes: body.notes ? String(body.notes).trim() : null,
        status,
      },
    })

    // تکلیف اختیاری همراه جلسه
    let task: { id: string; title: string; items: { id: string; text: string }[] } | null = null
    const items: string[] = Array.isArray(body.taskItems)
      ? body.taskItems.map((t: unknown) => String(t).trim()).filter(Boolean)
      : []

    if (items.length > 0) {
      const student = await db.student.findUnique({ where: { id: studentId } })
      const title =
        body.taskTitle && String(body.taskTitle).trim()
          ? String(body.taskTitle).trim()
          : `تکالیف جلسه ${formatJalaliLong(date)}${student ? ` — ${student.name}` : ''}`
      const dueDate = body.taskDueDate ? new Date(body.taskDueDate) : null

      const created = await db.task.create({
        data: {
          studentId,
          title,
          dueDate: dueDate && !isNaN(dueDate.getTime()) ? dueDate : null,
          items: { create: items.map((text, order) => ({ text, order })) },
        },
        include: { items: { orderBy: { order: 'asc' } } },
      })
      task = { id: created.id, title: created.title, items: created.items.map((i) => ({ id: i.id, text: i.text })) }
    }

    return NextResponse.json({ session, task })
  } catch (e) {
    console.error('POST /api/sessions error', e)
    return NextResponse.json({ error: 'ثبت جلسه ناموفق بود' }, { status: 500 })
  }
}
