import { NextResponse } from 'next/server'
import { db } from '@/lib/db'

/**
 * بررسی سلامت — سبک، ولی از دور ۱۰ دیتابیس را هم لمس می‌کند:
 * پیام «سرور زنده است» وقتی دروغ می‌گفت که HTTP بالا بود ولی فایل DB
 * خراب بود و همهٔ APIها ۱۷ ساعت خطا می‌دادند (بازیافت سندباکس).
 * حالا ok:true فقط وقتی است که یک کوئری واقعی هم جواب بدهد.
 */
export async function GET() {
  try {
    await db.$queryRawUnsafe('SELECT 1')
    return NextResponse.json(
      { ok: true, db: true, ts: Date.now() },
      { headers: { 'cache-control': 'no-store' } }
    )
  } catch (e) {
    return NextResponse.json(
      { ok: false, db: 'error', detail: e instanceof Error ? e.message.slice(0, 120) : 'db', ts: Date.now() },
      { status: 503, headers: { 'cache-control': 'no-store' } }
    )
  }
}
