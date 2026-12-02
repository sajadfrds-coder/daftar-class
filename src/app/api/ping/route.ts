import { NextResponse } from 'next/server'

/**
 * بررسی سلامت — سبک‌ترین مسیر ممکن: بدون دیتابیس، بدون زمان‌بند.
 * برای مانیتورینگ بیرونی (مثل UptimeRobot) و زنده نگه‌داشتن نمونه سرور.
 */
export async function GET() {
  return NextResponse.json(
    { ok: true, ts: Date.now() },
    { headers: { 'cache-control': 'no-store' } }
  )
}
