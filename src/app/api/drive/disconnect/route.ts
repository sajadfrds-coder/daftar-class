import { NextResponse } from 'next/server'
import { getDrive, setSetting } from '@/lib/settings'

export async function POST() {
  try {
    const drive = await getDrive()
    if (drive) {
      await setSetting('drive', {
        clientId: drive.clientId,
        clientSecret: drive.clientSecret,
        refreshToken: undefined,
      })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('POST /api/drive/disconnect error', e)
    return NextResponse.json({ error: 'قطع اتصال ناموفق بود' }, { status: 500 })
  }
}
