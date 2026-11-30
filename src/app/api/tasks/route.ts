import { NextResponse } from 'next/server'
import { db } from '@/lib/db'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const studentId = String(body.studentId || '')
    const title = String(body.title || '').trim()
    const items: string[] = Array.isArray(body.items)
      ? body.items.map((t: unknown) => String(t).trim()).filter(Boolean)
      : []

    if (!studentId) return NextResponse.json({ error: 'شاگرد را انتخاب کن' }, { status: 400 })
    if (!title) return NextResponse.json({ error: 'عنوان تکلیف را بنویس' }, { status: 400 })
    if (items.length === 0) return NextResponse.json({ error: 'حداقل یک مورد به چک‌لیست اضافه کن' }, { status: 400 })

    const dueDate = body.dueDate ? new Date(body.dueDate) : null
    const task = await db.task.create({
      data: {
        studentId,
        title,
        dueDate: dueDate && !isNaN(dueDate.getTime()) ? dueDate : null,
        items: { create: items.map((text, order) => ({ text, order })) },
      },
    })
    return NextResponse.json({ task })
  } catch (e) {
    console.error('POST /api/tasks error', e)
    return NextResponse.json({ error: 'ثبت تکلیف ناموفق بود' }, { status: 500 })
  }
}
