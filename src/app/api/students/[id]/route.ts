import { NextResponse } from 'next/server'
import { db } from '@/lib/db'

interface Params {
  params: Promise<{ id: string }>
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { id } = await params
    const body = await request.json()

    const data: Record<string, string | null> = {}
    if (body.name !== undefined) data.name = String(body.name).trim()
    if (body.email !== undefined) data.email = body.email ? String(body.email).trim() : null
    if (body.level !== undefined) data.level = body.level ? String(body.level).trim() : null
    if (body.notes !== undefined) data.notes = body.notes ? String(body.notes).trim() : null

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
