import { NextResponse } from 'next/server'
import { teacherOnly, errorResponse } from '@/lib/rbac'
import { getTallerStatus, pushTaller } from '@/lib/taller-sync'

/**
 * دور ۸۸ — سینک دوطرفه با میزکار اسپانیایی (Taller Español).
 *
 *  GET  — وضعیت اتصال برای کارت تنظیمات (configured/راز مشترک/آخرین ارسال).
 *  POST — «ارسالِ الان»: اسنپ‌شات امضادار شاگردان (قالب v15) به مسیر
 *         /api/sync/push میزکار می‌رود؛ بیکن ۶۰ ثانیه‌ای taller-sync.ts هم
 *         خودکار همین کار را روی تغییر واقعی انجام می‌دهد.
 *
 * هر دو مسیر فقط استاد — وضعیت اتصال چیزی به بیرون لو نمی‌دهد.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

export async function GET(request: Request) {
  try {
    const deny = await teacherOnly(request)
    if (deny) return deny
    const st = await getTallerStatus()
    return NextResponse.json(st, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e, { scope: 'GET /api/sync/taller', extra: { configured: false } })
  }
}

export async function POST(request: Request) {
  try {
    const deny = await teacherOnly(request)
    if (deny) return deny
    const r = await pushTaller()
    if (r.ok) return NextResponse.json(r, { headers: NO_STORE })
    const status = r.code === 'network-error' || r.code === 'http-error' ? 502 : 400
    return NextResponse.json(
      { ok: false, error: r.code, detail: r.errorFa },
      { status, headers: NO_STORE },
    )
  } catch (e) {
    return errorResponse(e, { scope: 'POST /api/sync/taller', extra: { ok: false } })
  }
}
