import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { createTransport } from '@/lib/email'
import type { SmtpSettings } from '@/lib/types'

export async function POST(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const body = await request.json()
    const smtp: SmtpSettings = {
      host: String(body.host || 'smtp.gmail.com').trim(),
      port: parseInt(String(body.port || 465), 10),
      user: String(body.user || '').trim(),
      pass: String(body.pass || ''),
      from: String(body.from || body.user || '').trim(),
    }

    if (!smtp.user || !smtp.pass)
      return NextResponse.json({ ok: false, error: 'ایمیل جیمیل و رمز برنامه را کامل وارد کن' })

    const transport = createTransport(smtp)
    await transport.verify()
    return NextResponse.json({ ok: true })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'اتصال ناموفق بود'
    console.error('POST /api/settings/test-smtp error', e)
    return NextResponse.json({ ok: false, error: message })
  }
}
