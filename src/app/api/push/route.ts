import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getVapidPublicKey } from '@/lib/push'

/** اشتراک اعلان مرورگر استاد (Web Push) */

export async function GET() {
  try {
    const publicKey = await getVapidPublicKey()
    return NextResponse.json({ publicKey })
  } catch (e) {
    console.error('GET /api/push error', e)
    return NextResponse.json({ error: 'دریافت کلید اعلان ناموفق بود' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const endpoint = String(body.endpoint || '')
    const keys = body.keys as { p256dh?: string; auth?: string } | undefined
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return NextResponse.json({ error: 'اشتراک نامعتبر است' }, { status: 400 })
    }
    const existing = await db.pushSubscription.findUnique({ where: { endpoint } })
    if (existing) {
      await db.pushSubscription.update({
        where: { endpoint },
        data: { p256dh: keys.p256dh, auth: keys.auth },
      })
    } else {
      await db.pushSubscription.create({
        data: { endpoint, p256dh: keys.p256dh, auth: keys.auth },
      })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('POST /api/push error', e)
    return NextResponse.json({ error: 'ثبت اشتراک اعلان ناموفق بود' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const endpoint = String(body.endpoint || '')
    if (endpoint) {
      await db.pushSubscription.deleteMany({ where: { endpoint } })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('DELETE /api/push error', e)
    return NextResponse.json({ error: 'حذف اشتراک ناموفق بود' }, { status: 500 })
  }
}
