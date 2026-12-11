import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل

interface Params {
  params: Promise<{ id: string }>
}

/** تغییر وضعیت جلسه (برگزار/لغو/جبرانی) و ویرایش یادداشت */
export async function PATCH(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const { id } = await params
    const body = await request.json()

    const session = await db.session.findUnique({ where: { id } })
    if (!session) return NextResponse.json({ error: 'جلسه پیدا نشد' }, { status: 404 })

    const data: Record<string, unknown> = {}
    const validStatuses = ['held', 'canceled', 'makeup']
    if (body.status !== undefined) {
      if (!validStatuses.includes(String(body.status)))
        return NextResponse.json({ error: 'وضعیت نامعتبر است' }, { status: 400 })
      data.status = String(body.status)
    }
    if (body.notes !== undefined) data.notes = body.notes ? String(body.notes).trim() : null

    const updated = await db.session.update({ where: { id }, data })
    void kickSync() // سینک فوری: لغو/جبرانی/یادداشت جلسه همان لحظه به ربات می‌رسد
    return NextResponse.json({ session: updated })
  } catch (e) {
    console.error('PATCH /api/sessions/[id] error', e)
    return NextResponse.json({ error: 'به‌روزرسانی جلسه ناموفق بود' }, { status: 500 })
  }
}

export async function DELETE(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const { id } = await params
    await db.session.delete({ where: { id } })
    void kickSync()
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('DELETE /api/sessions/[id] error', e)
    return NextResponse.json({ error: 'حذف جلسه ناموفق بود' }, { status: 500 })
  }
}
