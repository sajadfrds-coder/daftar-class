import { NextResponse } from 'next/server'
import { db } from '@/lib/db'

interface Params {
  params: Promise<{ id: string }>
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { id } = await params
    const body = await request.json()

    const data: Record<string, string | number | null> = {}
    if (body.name !== undefined) data.name = String(body.name).trim()
    if (body.email !== undefined) data.email = body.email ? String(body.email).trim() : null
    if (body.level !== undefined) data.level = body.level ? String(body.level).trim() : null
    if (body.notes !== undefined) data.notes = body.notes ? String(body.notes).trim() : null

    // شناسهٔ تلگرام شاگرد — ورودی دستی استاد (پاک‌سازی: ارقام فارسی، فاصله‌ها)
    // نکتهٔ null: JSON null یا رشتهٔ خالی باید SQL NULL شود، نه رشتهٔ «null»
    if (body.telegramChatId !== undefined) {
      if (body.telegramChatId === null || body.telegramChatId === '') {
        data.telegramChatId = null
      } else {
        const raw = String(body.telegramChatId).replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
        data.telegramChatId = raw.replace(/\s+/g, '').trim() || null
      }
    }

    // ★ فیلدهای پروفایل کامل
    if (body.birthYear !== undefined)
      data.birthYear = body.birthYear === null || body.birthYear === '' ? null : Number(body.birthYear) || null
    if (body.goal !== undefined) data.goal = body.goal ? String(body.goal).trim() : null
    if (body.materials !== undefined) data.materials = body.materials ? String(body.materials).trim() : null

    // وضعیت شاگرد: فعال | معلق | تمام‌شده
    if (body.status !== undefined) {
      const st = String(body.status)
      if (['active', 'paused', 'finished'].includes(st)) data.status = st
    }

    // هدف ماهانهٔ تمرین (دقیقه)
    if (body.monthlyGoalMinutes !== undefined) {
      const v = Number(body.monthlyGoalMinutes)
      data.monthlyGoalMinutes = Number.isFinite(v) && v > 0 ? Math.round(v) : null
    }

    // راه‌های تماس والدین + پیوند خانوادگی
    if (body.parentEmail !== undefined)
      data.parentEmail = body.parentEmail ? String(body.parentEmail).trim() : null
    // نکتهٔ null: JSON null باید SQL NULL شود، نه رشتهٔ «null»
    if (body.parentChatId !== undefined) {
      if (body.parentChatId === null || body.parentChatId === '') {
        data.parentChatId = null
      } else {
        const raw = String(body.parentChatId).replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
        data.parentChatId = raw.replace(/\s+/g, '').trim() || null
      }
    }
    if (body.familyKey !== undefined) {
      const fk = body.familyKey ? String(body.familyKey).trim().replace(/\s+/g, '-') : ''
      data.familyKey = fk || null
    }

    const student = await db.student.update({ where: { id }, data })
    return NextResponse.json({ student })
  } catch (e) {
    console.error('PATCH /api/students/[id] error', e)
    return NextResponse.json({ error: 'ویرایش شاگرد ناموفق بود' }, { status: 500 })
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { id } = await params
    await db.student.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('DELETE /api/students/[id] error', e)
    return NextResponse.json({ error: 'حذف شاگرد ناموفق بود' }, { status: 500 })
  }
}
