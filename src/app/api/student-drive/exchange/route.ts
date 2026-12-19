import { NextResponse } from 'next/server'
import { connectStudentDrive } from '@/lib/student-drive'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * تکمیل اتصالِ گوگل درایوِ شخصی شاگرد (نسخهٔ ۱۵).
 * امنیت: state همان توکنِ امنِ شاگرد است — بدون آن هیچ اتصالی بسته نمی‌شود.
 * POST /api/student-drive/exchange  { code, state, origin }
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  try {
    const body = await safeJson<Record<string, any>>(request)
    const code = String(body.code || '')
    const state = String(body.state || '')
    const origin = String(body.origin || '')
    if (!code || !state || !origin) {
      return NextResponse.json({ error: 'اطلاعات ناقص است — دوباره از ربات شروع کن' }, { status: 400 })
    }
    const r = await connectStudentDrive(code, state, origin)
    if (!r.ok) return NextResponse.json({ error: r.error || 'اتصال ناموفق بود' }, { status: 400 })
    return NextResponse.json({ ok: true, email: r.email, folderUrl: r.folderUrl })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'اتصال به گوگل ناموفق بود'
    console.error('POST /api/student-drive/exchange error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
