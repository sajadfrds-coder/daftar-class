import { NextResponse } from 'next/server'
import { teacherOnly } from '@/lib/rbac'
import { exchangeCode } from '@/lib/drive'
import { getDrive, setDriveSettings } from '@/lib/settings'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  try {
    // دور ۱۲ — دروازهٔ ورود: تعویض کد OAuth و نصب توکن فقط برای استادِ واردشده
    const deny = await teacherOnly(request)
    if (deny) return deny
    const body = await safeJson<Record<string, any>>(request)
    const code = String(body.code || '')
    const origin = String(body.origin || '')
    if (!code || !origin) return NextResponse.json({ error: 'اطلاعات ناقص است' }, { status: 400 })

    const drive = await getDrive()
    if (!drive || !drive.clientId || !drive.clientSecret)
      return NextResponse.json({ error: 'تنظیمات گوگل کامل نیست' }, { status: 400 })

    const refreshToken = await exchangeCode(drive, code, origin)
    // نسخهٔ ۲۴: جیمیل هم‌رسانیِ استاد حذف نمی‌شود (قبلاً این مسیر پاکش می‌کرد)
    // مرحلهٔ ۱۳ ممیزی: توکن از این مسیر هم رمز‌شده ذخیره می‌شود (قبلاً plaintext بود)
    await setDriveSettings({
      clientId: drive.clientId,
      clientSecret: drive.clientSecret,
      refreshToken,
      teacherEmail: drive.teacherEmail,
    })

    // سینک فوری: نمونهٔ اصلی (ربات) همان لحظه توکن تازه را ببینَد
    try {
      const { kickSync } = await import('@/lib/sync')
      kickSync()
    } catch { /* اختیاری */ }

    return NextResponse.json({ ok: true })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'اتصال به گوگل ناموفق بود'
    console.error('POST /api/drive/exchange error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
