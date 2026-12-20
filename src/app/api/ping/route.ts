import { NextResponse } from 'next/server'
import { readdir, stat } from 'fs/promises'
import path from 'path'
import { db, databaseFilePath, collectDbLifeFacts } from '@/lib/db'
import { pollHealthInfo, getTelegram } from '@/lib/telegram'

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
 *
 * دور ۶۵ — رصدِ بقا: نگهبان بیرونی حالا سنِ اسنپ‌شات (backup.ageMin)، شمارِ
 * نسخه‌های دو مکان (snaps / tmpSnaps)، «بذرِ تازه‌شدنِ» دیتابیس (freshSeed) و
 * مهرِ آخرین بازیابیِ خودکار (restoredFrom) را هم می‌بیند — شاهد ۲۰۲۶-۱۲-۲۴:
 * بازیافت سندباکس کل DB را به دادهٔ نمونه برگرداند و هیچ نشانگری نداشت.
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
    // ——— دور ۶۴ — پینگ دیگر «سبزِ دروغ» نمی‌گوید ———
    // شاهد ۲۰۲۶-۱۲-۲۱: ردیف تلگرام بی‌توکن شد؛ چون هیچ فراخوان Bot API
    // شروع نمی‌شود، failStreak=0 می‌ماند و bot.blind=false یعنی «سالم» —
    // در حالی که ربات کاملاً خاموش بود و /debug بی‌پاسخ ماند. حالا پینگ
    // «تنظیم‌بودنِ» ربات را جدا گزارش می‌کند تا نگهبان بیرونی بی‌درنگ ببیند.
    let configured = false
    try {
      configured = Boolean((await getTelegram())?.botToken)
    } catch { configured = false }

    // ——— دور ۶۵ — اثر انگشتِ نمونه (iid) ———
    // برای تشخیصِ «پارادوکسِ رلهٔ خودی» در telegram-ha: نسخهٔ ابری پینگِ مقصدِ
    // رله را می‌زند و اگر iid همانِ خودش بود می‌داند که رله به خودِ او اشاره
    // می‌کند (نمونهٔ اصلیِ تنها) و رهبریِ زمان‌بند را نمی‌واگذارد. sha256 از
    // instanceId — نه خودِ شناسه — تا در پاسخِ عمومی چیزی از درون لو نرود.
    let iid: string | null = null
    try {
      const { getSetting } = await import('@/lib/settings')
      const { createHash } = await import('crypto')
      const instanceId = await getSetting<string>('instanceId')
      if (instanceId) iid = createHash('sha256').update(String(instanceId)).digest('hex').slice(0, 10)
    } catch { /* بی‌اهمیت */ }

    // ——— دور ۶۵ — رصدِ بقا (همهٔ فیلدها fail-soft) ———
    const backup = { lastSnapAt: null as string | null, ageMin: null as number | null, snaps: 0, tmpSnaps: 0 }
    let freshSeed = false
    let restoredFrom: string | null = null
    try {
      const dir = path.join(path.dirname(databaseFilePath()), 'backups')
      const names = (await readdir(dir)).filter((n) => /^snap-.*\.db$/.test(n))
      backup.snaps = names.length
      let newest = 0
      for (const n of names) {
        try {
          const s = await stat(path.join(dir, n))
          if (s.mtimeMs > newest) newest = s.mtimeMs
        } catch { /* بی‌اهمیت */ }
      }
      if (newest) {
        backup.lastSnapAt = new Date(newest).toISOString()
        backup.ageMin = Math.round((Date.now() - newest) / 60_000)
      }
    } catch { /* پوشهٔ بکاپ نیست */ }
    try {
      backup.tmpSnaps = (await readdir('/tmp/daftar-backups')).filter((n) => /^custom-.*\.db$/.test(n)).length
    } catch { backup.tmpSnaps = 0 }
    try {
      // کلاینتِ مشترک کافی است — پینگ فایلی عوض نمی‌کند
      const life = await collectDbLifeFacts(db)
      freshSeed = life.seeded && !life.hasBotToken && !life.hasTeacherPassword && !life.hasBackupActivity
      const rows = (await db.$queryRawUnsafe("SELECT value FROM Setting WHERE key='lastAutoRestoreFrom'")) as { value?: string }[]
      restoredFrom = rows[0]?.value ? String(rows[0].value) : null
    } catch { /* fail-soft */ }

    return NextResponse.json(
      {
        ok: true,
        db: true,
        bot: { configured, blind: configured && p.failStreak >= 3, failStreak: p.failStreak, lastOkAt: p.lastOkAt },
        queue,
        ts: Date.now(),
        backup,
        freshSeed,
        restoredFrom,
        iid,
      },
      { headers: { 'cache-control': 'no-store' } }
    )
  } catch (e) {
    return NextResponse.json(
      { ok: false, db: 'error', detail: e instanceof Error ? e.message.slice(0, 120) : 'db', ts: Date.now() },
      { status: 503, headers: { 'cache-control': 'no-store' } }
    )
  }
}
