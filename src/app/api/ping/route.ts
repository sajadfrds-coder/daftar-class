import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { pollHealthInfo } from '@/lib/telegram'

/**
 * بررسی سلامت — سبک، ولی از دور ۱۰ دیتابیس را هم لمس می‌کند:
 * پیام «سرور زنده است» وقتی دروغ می‌گفت که HTTP بالا بود ولی فایل DB
 * خراب بود و همهٔ APIها ۱۷ ساعت خطا می‌دادند (بازیافت سندباکس).
 * حالا ok:true فقط وقتی است که یک کوئری واقعی هم جواب بدهد.
 *
 * دور ۲۹ — نشانهٔ زندهٔ ربات تلگرام (bot): نگهبان‌های بیرونی (کرون) فقط همین
 * endpoint را می‌بینند؛ با اضافه‌شدنِ نشانگرِ کوری، نگهبان می‌تواند باتِ کور را هم
 * از سرورِ سالم تشخیص بدهد — بدون احتیاج به لاگین استاد (health نیاز به کوکی دارد).
 * poll.blind یعنی فراخوان‌های Bot API پیاپی خطای شبکه می‌خورند؛ ts همان زمان
 * آخرین فراخوان موفق است (null = از بوت هنوز هیچ فراخوانی موفق نشده).
 */
export async function GET() {
  try {
    await db.$queryRawUnsafe('SELECT 1')
    const p = pollHealthInfo()
    // دور ۵۳ — عمق صف ارسال: نگهبان‌های بیرونی و پنل می‌بینند چند پیام معلق است
    let queue = 0
    try {
      queue = await db.botOutbox.count({ where: { sentAt: null, dead: false } })
    } catch { queue = 0 }
    return NextResponse.json(
      { ok: true, db: true, bot: { blind: p.failStreak >= 3, failStreak: p.failStreak, lastOkAt: p.lastOkAt }, queue, ts: Date.now() },
      { headers: { 'cache-control': 'no-store' } }
    )
  } catch (e) {
    return NextResponse.json(
      { ok: false, db: 'error', detail: e instanceof Error ? e.message.slice(0, 120) : 'db', ts: Date.now() },
      { status: 503, headers: { 'cache-control': 'no-store' } }
    )
  }
}
