import { NextResponse } from 'next/server'
import { teacherOnly, errorResponse } from '@/lib/rbac'
import { syncStatusInfo } from '@/lib/sync'

/**
 * وضعیت سینک دو-جهته — برای پنل تنظیمات.
 * هیچ دادهٔ حساسی (رمز/کلید) برنمی‌گرداند — فقط زمان‌ها و شمارنده‌ها.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  try {
    // دور ۱۲ — دروازهٔ ورود: فرادادهٔ سینک فقط برای استادِ واردشده
    const deny = await teacherOnly(request)
    if (deny) return deny
    const st = await syncStatusInfo()
    return NextResponse.json({ ok: true, sync: st })
  } catch (e) {
    return errorResponse(e, { scope: 'GET /api/sync/status', extra: { ok: false } })
  }
}
