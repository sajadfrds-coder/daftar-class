import { NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const name = String(body.name || '').trim()
    if (!name) return NextResponse.json({ error: 'نام شاگرد را وارد کن' }, { status: 400 })

    const student = await db.student.create({
      data: {
        name,
        email: body.email ? String(body.email).trim() : null,
        level: body.level ? String(body.level).trim() : null,
        notes: body.notes ? String(body.notes).trim() : null,
        token: randomBytes(10).toString('hex'),
        parentToken: randomBytes(16).toString('hex'),
      },
    })
    return NextResponse.json({ student })
  } catch (e) {
    console.error('POST /api/students error', e)
    return NextResponse.json({ error: 'ثبت شاگرد ناموفق بود' }, { status: 500 })
  }
}
