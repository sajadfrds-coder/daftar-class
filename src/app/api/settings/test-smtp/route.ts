import { teacherOnly, teacherContext, canWrite } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { createTransport } from '@/lib/email'
import type { SmtpSettings } from '@/lib/types'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

export async function POST(request: Request) {
    const deny = await teacherOnly(request)
    if (deny) return deny
    // مرحلهٔ ۱۲ ممیزی (P1) — viewer فقط‌خواندن: mutation بدون canWrite بسته
    const _t12 = await teacherContext(request)
    if (!canWrite(_t12.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
  try {
    const body = await safeJson<Record<string, any>>(request)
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
