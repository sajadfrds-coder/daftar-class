import { NextResponse } from 'next/server'
import { db } from '@/lib/db'

interface Params {
  params: Promise<{ id: string }>
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { id } = await params
    const body = await request.json()

    const task = await db.task.findUnique({ where: { id }, include: { submission: true } })
    if (!task) return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })

    const data: Record<string, unknown> = {}
    if (body.status !== undefined) data.status = String(body.status)
    if (body.title !== undefined) data.title = String(body.title).trim()
    if (body.sentAt !== undefined) data.sentAt = body.sentAt ? new Date(body.sentAt) : null
    if (body.sentVia !== undefined) data.sentVia = body.sentVia || null
    // مهلت تحویل قابل تغییر است — برای «تمدید مهلت» تکلیف‌های عقب‌افتاده
    if (body.dueDate !== undefined) data.dueDate = body.dueDate ? new Date(body.dueDate) : null

    // ثبت بازخورد و کیفیت روی submission
    const subData: Record<string, unknown> = {}
    if (body.quality !== undefined) subData.quality = body.quality === null ? null : parseInt(String(body.quality), 10)
    if (body.feedback !== undefined) subData.feedback = body.feedback ? String(body.feedback).trim() : null

    const becomingChecked = body.status === 'checked'
    if (becomingChecked) subData.checkedAt = new Date()

    if (Object.keys(subData).length > 0 && task.submission) {
      await db.submission.update({ where: { taskId: id }, data: subData })
    }

    const updated = await db.task.update({ where: { id }, data })
    return NextResponse.json({ task: updated })
  } catch (e) {
    console.error('PATCH /api/tasks/[id] error', e)
    return NextResponse.json({ error: 'به‌روزرسانی تکلیف ناموفق بود' }, { status: 500 })
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { id } = await params
    await db.task.delete({ where: { id } })
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('DELETE /api/tasks/[id] error', e)
    return NextResponse.json({ error: 'حذف تکلیف ناموفق بود' }, { status: 500 })
  }
}
