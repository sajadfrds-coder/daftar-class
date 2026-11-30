import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { exchangeCode } from '@/lib/drive'
import { getDrive, setSetting } from '@/lib/settings'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const code = String(body.code || '')
    const origin = String(body.origin || '')
    if (!code || !origin) return NextResponse.json({ error: 'اطلاعات ناقص است' }, { status: 400 })

    const drive = await getDrive()
    if (!drive || !drive.clientId || !drive.clientSecret)
      return NextResponse.json({ error: 'تنظیمات گوگل کامل نیست' }, { status: 400 })

    const refreshToken = await exchangeCode(drive, code, origin)
    await setSetting('drive', {
      clientId: drive.clientId,
      clientSecret: drive.clientSecret,
      refreshToken,
    })

    return NextResponse.json({ ok: true })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'اتصال به گوگل ناموفق بود'
    console.error('POST /api/drive/exchange error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
