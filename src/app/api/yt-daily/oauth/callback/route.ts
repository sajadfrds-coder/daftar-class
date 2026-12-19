import { NextResponse } from 'next/server'
import { completeGoogleAuth } from '@/lib/yt-daily'
import { teacherOnly } from '@/lib/rbac'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * تکمیل اتصال OAuth YouTube.
 * POST /api/yt-daily/oauth/callback  { code, state, origin }
 *
 * امنیت: state باید با yt: شروع شود و csrf ذخیره‌شده مطابقت داشته باشد.
 * از کامپوننت yt-daily-callback.tsx (بعد از ریدایرکت گوگل) صدا زده می‌شود.
 * اپدیت فوق‌سنگین (P0) — مسیر قبلاً بدون احراز بود؛ حالا فقط استادِ واردشده.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const body = await safeJson<Record<string, any>>(request)
    const code = String(body.code || '')
    const state = String(body.state || '')
    const origin = String(body.origin || '')
    if (!code || !state || !origin) {
      return NextResponse.json({ error: 'اطلاعات ناقص است — دوباره از ربات شروع کن' }, { status: 400 })
    }
    const r = await completeGoogleAuth(code, state, origin)
    if (!r.ok) return NextResponse.json({ error: r.error || 'اتصال ناموفق بود' }, { status: 400 })
    return NextResponse.json({ ok: true, email: r.email })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'اتصال به Google YouTube ناموفق بود'
    console.error('POST /api/yt-daily/oauth/callback error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
