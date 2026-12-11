import { NextResponse } from 'next/server'
import { syncStatusInfo } from '@/lib/sync'

/**
 * وضعیت سینک دو-جهته — برای پنل تنظیمات.
 * هیچ دادهٔ حساسی (رمز/کلید) برنمی‌گرداند — فقط زمان‌ها و شمارنده‌ها.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  try {
    const st = await syncStatusInfo()
    return NextResponse.json({ ok: true, sync: st })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
