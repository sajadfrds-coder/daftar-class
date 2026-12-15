import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { secureCompare } from '@/lib/secure-compare'

/**
 * نظرسنجی پایان جلسه — شاگرد با توکن خودش امتیاز ۱-۵ و توضیح می‌فرستد.
 * POST /api/session-feedback  { token, sessionId, rating, comment? }
 */
export async function POST(request: Request) {
  try {
    await schemaReady
    const body = await request.json()
    const token = String(body.token || '')
    const sessionId = String(body.sessionId || '')
    const rating = Number(body.rating)
    const comment = body.comment ? String(body.comment).trim().slice(0, 500) : null

    if (!token || !sessionId) return NextResponse.json({ error: 'اطلاعات ناقص است' }, { status: 400 })
    if (!Number.isInteger(rating) || rating < 1 || rating > 5)
      return NextResponse.json({ error: 'امتیاز باید بین ۱ تا ۵ باشد' }, { status: 400 })

    // جلسه باید متعلق به همین شاگرد باشد — مرحلهٔ ۱: مقایسهٔ زمان-ثابت توکن
    const session = await db.session.findUnique({
      where: { id: sessionId },
      include: { student: true, feedback: true },
    })
    if (!session || !secureCompare(session.student.token, token))
      return NextResponse.json({ error: 'جلسه پیدا نشد' }, { status: 404 })

    // جلوگیری از تکرار — یک جلسه یک نظر
    if (session.feedback) return NextResponse.json({ error: 'برای این جلسه قبلاً نظر داده‌ای' }, { status: 400 })

    const fb = await db.sessionFeedback.create({
      data: { sessionId, rating, comment },
    })
    return NextResponse.json({ ok: true, rating: fb.rating })
  } catch (e) {
    console.error('POST /api/session-feedback error', e)
    return NextResponse.json({ error: 'ثبت نظر ناموفق بود' }, { status: 500 })
  }
}
