import { NextResponse } from 'next/server'
import { teacherOnly } from '@/lib/rbac'
import { getDrive } from '@/lib/settings'
import { buildAuthUrl } from '@/lib/drive'

export async function GET(request: Request) {
  try {
    // دور ۱۲ — دروازهٔ ورود: لینک اتصال درایو فقط برای استادِ واردشده
    const deny = await teacherOnly(request)
    if (deny) return deny
    const { searchParams } = new URL(request.url)
    const origin = searchParams.get('origin') || ''
    const drive = await getDrive()

    if (!drive || !drive.clientId || !drive.clientSecret)
      return NextResponse.json({ error: 'اول Client ID و Secret گوگل را در تنظیمات ذخیره کن' }, { status: 400 })
    if (!origin) return NextResponse.json({ error: 'آدرس سایت مشخص نیست' }, { status: 400 })

    return NextResponse.json({ url: buildAuthUrl(drive, origin) })
  } catch (e) {
    console.error('GET /api/drive/auth-url error', e)
    return NextResponse.json({ error: 'ساخت لینک اتصال ناموفق بود' }, { status: 500 })
  }
}
