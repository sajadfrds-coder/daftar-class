import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { seedIfEmpty } from '@/lib/seed'
import { setSetting } from '@/lib/settings'

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const mode = body.mode === 'wipe' ? 'wipe' : 'reseed'

    await db.submission.deleteMany()
    await db.taskItem.deleteMany()
    await db.task.deleteMany()
    await db.session.deleteMany()
    await db.student.deleteMany()
    await db.setting.deleteMany({ where: { key: 'seeded' } })

    if (mode === 'reseed') {
      await seedIfEmpty()
    }

    return NextResponse.json({ ok: true, mode })
  } catch (e) {
    console.error('POST /api/reset error', e)
    return NextResponse.json({ error: 'بازنشانی ناموفق بود' }, { status: 500 })
  }
}
