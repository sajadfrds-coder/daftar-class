import { NextResponse } from 'next/server'
import { getSmtp, getDrive, getTeacherName } from '@/lib/settings'
import { setSetting } from '@/lib/settings'
import type { DriveSettings, SmtpSettings } from '@/lib/types'

export async function GET() {
  try {
    const [teacherName, smtp, drive] = await Promise.all([getTeacherName(), getSmtp(), getDrive()])
    return NextResponse.json({
      teacherName,
      smtpConfigured: Boolean(smtp && smtp.user && smtp.pass),
      smtpFrom: smtp?.from || smtp?.user || null,
      smtpUser: smtp?.user || null,
      smtpHost: smtp?.host || 'smtp.gmail.com',
      smtpPort: smtp?.port || 465,
      driveConfigured: Boolean(drive && drive.clientId && drive.clientSecret),
      driveConnected: Boolean(drive && drive.refreshToken),
    })
  } catch (e) {
    console.error('GET /api/settings error', e)
    return NextResponse.json({ error: 'خطا در دریافت تنظیمات' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()

    if (body.teacherName !== undefined) {
      await setSetting('teacherName', String(body.teacherName).trim() || 'استاد')
    }

    if (body.smtp) {
      const s = body.smtp
      const smtp: SmtpSettings = {
        host: String(s.host || 'smtp.gmail.com').trim(),
        port: parseInt(String(s.port || 465), 10),
        user: String(s.user || '').trim(),
        pass: String(s.pass || ''),
        from: String(s.from || s.user || '').trim(),
      }
      // اگر رمز خالی بود، رمز قبلی حفظ شود
      if (!smtp.pass) {
        const prev = await getSmtp()
        if (prev) smtp.pass = prev.pass
      }
      await setSetting('smtp', smtp)
    }

    if (body.drive) {
      const d = body.drive
      const prev = await getDrive()
      const drive: DriveSettings = {
        clientId: String(d.clientId || '').trim(),
        clientSecret: String(d.clientSecret || '').trim(),
        refreshToken: d.keepRefreshToken && prev ? prev.refreshToken : undefined,
      }
      await setSetting('drive', drive)
    }

    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('POST /api/settings error', e)
    return NextResponse.json({ error: 'ذخیره تنظیمات ناموفق بود' }, { status: 500 })
  }
}
