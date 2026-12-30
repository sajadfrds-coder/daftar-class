/**
 * نقطهٔ شروع سرور Next.js — یک‌بار با بالا آمدن سرور اجرا می‌شود.
 * زمان‌بند تکالیف هفتگی و یادآوری‌های خودکار را روشن می‌کند،
 * حلقهٔ سریعِ ربات تلگرام (فقط وقتی وب‌هوک فعال نیست) را فعال می‌کند
 * و نگهبان «همیشه‌آنلاین» ربات را روشن می‌کند: ترمیم خودکار وب‌هوک،
 * رلهٔ آپدیت‌ها به همین نمونهٔ اصلی و سنجش سلامت نسخهٔ ابری.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  // فاز ۲ (۱۵) — seed از مسیرهای داغ جدا شد: به‌جای هربارِ Poll داشبورد، فقط
  // هنگام بالاآمدن سرور. هر دو عمل idempotent هستند و روی دیتابیسِ پر هیچ
  // نوشتنی نمی‌زنند (فقط یک lookup). عمداً قبل از گاردِ dev است — دیتابیسِ
  // تازهٔ محیط توسعه هم باید دادهٔ نمونه بگیرد.
  //
  // مهم: اول schemaReady — مهاجرتِ خودکارِ db.ts باید تمام شده باشد؛ وگرنه
  // seedIfEmpty با P2021 («جدول Setting وجود ندارد») جلوِ DDL می‌دوید
  // (یافتهٔ تستِ دودِ استندالون). روی دیتابیسِ خالیِ بدونِ اسکیما هم
  // schemaReady fail-closed می‌شود و اینجا فقط با پیامِ روشن در لاگ می‌آید.
  try {
    const { schemaReady } = await import('@/lib/db')
    await schemaReady
    const { seedIfEmpty } = await import('@/lib/seed')
    const seeded = await seedIfEmpty()
    if (seeded) console.log('[instrumentation] دیتابیس خالی بود — دادهٔ نمونه ساخته شد')
  } catch (e) {
    console.error('instrumentation bootstrap (seed) failed', e instanceof Error ? e.message : e)
  }
  // دور ۸۲ (گام ۳) — ستون‌های بستهٔ تصحیحِ دفتر کل (archived/archivedAt) باید
  // پیش از هر کوئریِ Prisma روی DriveExchange به نمونه‌های قدیمی برسند؛
  // اینجا در بوت، قبل از هر مسیر و زمان‌بندی — idempotent + fail-soft.
  // (db.ts عمداً دست‌نخورده ماند — بایت‌پایداریِ 76eb20a9 حفظ شد.)
  try {
    const { ensureExchangeArchiveSchema } = await import('@/lib/drive-exchange-archive-schema')
    const ok = await ensureExchangeArchiveSchema()
    if (!ok) console.error('[instrumentation] رساندنِ ستون‌های آرشیو ناموفق (fail-soft)')
  } catch (e) {
    console.error('instrumentation bootstrap (archive schema) failed', e instanceof Error ? e.message : e)
  }
  // دور ۸۵ — ستون‌های نمرهٔ سند (grade/gradedAt/gradedBy/feedback) — همان
  // پلِ بوتِ آرشیو: پیش از هر کوئریِ Prisma به نمونه‌های قدیمی می‌رسند.
  // idempotent + fail-soft؛ db.ts باز هم دست‌نخورده ماند.
  try {
    const { ensureExchangeGradeSchema } = await import('@/lib/drive-exchange-grade-schema')
    const ok = await ensureExchangeGradeSchema()
    if (!ok) console.error('[instrumentation] رساندنِ ستون‌های نمرهٔ سند ناموفق (fail-soft)')
  } catch (e) {
    console.error('instrumentation bootstrap (grade schema) failed', e instanceof Error ? e.message : e)
  }
  try {
    const { ensureDefaultTeacher } = await import('@/lib/teachers')
    await ensureDefaultTeacher()
  } catch (e) {
    console.error('instrumentation bootstrap (teacher) failed', e instanceof Error ? e.message : e)
  }
  // دور ۱: ربات/زمان‌بند/سینک فقط در production — قبلاً در dev هم بالا می‌آمد و
  // پیام‌های واقعی شاگردها با کدِ در حال توسعه پردازش می‌شد و کند و خطادار بود.
  // برای تستِ موقتِ ربات در dev: BOT_IN_DEV=1 next dev
  if (process.env.NODE_ENV !== 'production' && process.env.BOT_IN_DEV !== '1') {
    console.log('[instrumentation] dev — ربات/زمان‌بند/سینک خاموش (BOT_IN_DEV=1 برای تست)')
    return
  }
  try {
    const { startScheduler } = await import('@/lib/scheduler')
    startScheduler()
  } catch (e) {
    console.error('instrumentation register failed', e)
  }
  // ماژول تکلیف روزانه یوتیوب — همگام با زمان‌بند اصلی (هر ۳۰ دقیقه)
  // مستقل از startScheduler: اگر خراب شود، زمان‌بند اصلی متوقف نمی‌شود.
  // خود ارکستراتور idempotent است و فقط در ساعت/روز مقرر ارسال می‌کند.
  try {
    const { startYtDailyScheduler } = await import('@/lib/yt-daily-scheduler')
    startYtDailyScheduler()
  } catch (e) {
    console.error('yt-daily scheduler start failed', e)
  }
  try {
    const { startTelegramFastPoll } = await import('@/lib/telegram')
    startTelegramFastPoll()
    console.log('[telegram] fast poll standby started (فقط وقتی وب‌هوک خاموش باشد)')
  } catch (e) {
    console.error('telegram fast poll start failed', e)
  }
  try {
    const { startBotHaGuard } = await import('@/lib/telegram-ha')
    startBotHaGuard()
  } catch (e) {
    console.error('bot-ha guard start failed', e)
  }
  // دور ۵۳ — بازیابیِ زمانِ بالا آمدن: تخلیهٔ فوری صفِ مانده از دوران خاموشی +
  // پیام «من برگشتم» به گفتگوی استاد اگر قطعی واقعی بوده. نبضِ سرور
  // (serverHeartbeatAt) توسط چرخهٔ ۵دقیقه‌ایِ retryOutbox زنده نگه داشته می‌شود.
  try {
    const { bootRecovery } = await import('@/lib/telegram')
    setTimeout(() => {
      void bootRecovery().catch((e) => console.error('[boot-recovery] failed', e))
    }, 12_000)
    console.log('[boot-recovery] زمان‌بندی شد — ۱۲ ثانیه بعد از بالا آمدن')
  } catch (e) {
    console.error('boot-recovery schedule failed', e)
  }
  // ربات نسخهٔ ۴: فلوش آمار مصرف API (۹۴)
  try {
    const { startUsageFlusher } = await import('@/lib/bot-stats')
    startUsageFlusher()
  } catch (e) {
    console.error('usage flusher start failed', e)
  }
  // نسخهٔ ۱۴: بیکن سینک لحظه‌ای دو-جهتهٔ ربات ↔ سایت
  try {
    const { startSyncBeacon } = await import('@/lib/sync')
    startSyncBeacon()
  } catch (e) {
    console.error('sync beacon start failed', e)
  }
  // دور ۸۸ — بیکنِ فرستندهٔ سینک دوطرفهٔ امضادار با میزکار اسپانیایی (Taller Español):
  // تغییر واقعی شاگردان → اسنپ‌شات امضادار v15 به /api/sync/push همتا
  try {
    const { startTallerSyncBeacon } = await import('@/lib/taller-sync')
    startTallerSyncBeacon()
  } catch (e) {
    console.error('taller sync beacon start failed', e)
  }
  // نسخهٔ ۱۵: منوی «/» تلگرام همیشه تازه است (دستورهای مشترک + ویژهٔ استاد)
  try {
    const { setupBotMenu } = await import('@/lib/telegram')
    void setupBotMenu().catch(() => {})
  } catch { /* اختیاری */ }
  // اپدیت فوق‌سنگین — یادآورهای هوشمند و پیشرفته بالاخره خودکار بالا می‌آیند:
  // قبلاً هر دو فقط با فراخوانی دستی POST شروع می‌شدند و با هر ری‌استارت می‌مردند —
  // تشخیص بی‌نمایی/تشدیدی/چک‌لیست هرگز اجرا نمی‌شد (کد مرده)
  try {
    const { startSmartReminderScheduler } = await import('@/lib/smart-reminder-scheduler')
    startSmartReminderScheduler()
    console.log('[smart-reminders] زمان‌بند یادآور هوشمند روشن شد')
  } catch (e) {
    console.error('smart-reminder scheduler start failed', e)
  }
  try {
    const { startAdvancedReminderScheduler } = await import('@/lib/advanced-reminder-scheduler')
    startAdvancedReminderScheduler()
    console.log('[advanced-reminders] زمان‌بند یادآور پیشرفته روشن شد')
  } catch (e) {
    console.error('advanced-reminder scheduler start failed', e)
  }
}
