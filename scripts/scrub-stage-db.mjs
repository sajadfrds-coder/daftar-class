#!/usr/bin/env node
/**
 * پاک‌سازی امن تنظیمات ربات در دیتابیسِ «بستهٔ انتشار» (.zcode-site/stage/db-seed):
 *
 *  • pollEnabled = false → نسخهٔ منتشرشدهٔ عمومی حقِ خواندن آپدیت‌ها (Poll) ندارد؛
 *    فقط «ارسال» می‌کند. آپدیت‌ها فقط روی نمونهٔ اصلی (سندباکس/پیش‌نمایش) خوانده
 *    می‌شوند — دو مصرف‌کنندهٔ همزمانِ getUpdates یعنی جنگِ ۴۰۹ تلگرام.
 *  • webhookUrl = null → وب‌هوک قدیمی (اگر در اسنپشات مانده) پاک شود.
 *  • توکن، گفتگوی استاد و بقیهٔ تنظیمات دست‌نخورده می‌مانند (برای ارسال).
 *
 * اجرا: node scripts/scrub-stage-db.mjs  (از restage-site.sh صدا زده می‌شود)
 */
import { PrismaClient } from '@prisma/client'

process.env.DATABASE_URL = 'file:/home/z/my-project/.zcode-site/stage/db-seed/custom.db'
const db = new PrismaClient()

try {
  const row = await db.setting.findUnique({ where: { key: 'telegram' } })
  if (!row) {
    console.log('[scrub] تنظیمات تلگرام در seed نیست — کاری لازم نیست')
  } else {
    const t = JSON.parse(row.value)
    t.pollEnabled = false
    t.webhookUrl = null
    await db.setting.update({
      where: { key: 'telegram' },
      data: { value: JSON.stringify(t) },
    })
    console.log('[scrub] seed تلگرام: pollEnabled=false، webhookUrl=null — توکن برای «ارسال» حفظ شد')
  }
} catch (e) {
  console.warn('[scrub] هشدار:', e?.message || e)
}

// دور ۳ — پاک‌سازی ghost های تستی از seed نشر عمومی (با سنگ‌مزار)
try {
  const markers = ['داور۳', '[دور۲-تست]', 'داور۳-ریپرو', 'ر۱۲ ']
  const ghosts = await db.student.findMany({ where: { OR: markers.map((m) => ({ name: { contains: m } })) }, select: { id: true, name: true } })
  for (const g of ghosts) {
    await db.$executeRawUnsafe('INSERT OR IGNORE INTO SyncTomb (id, "table", refId, deletedAt) VALUES (?, ?, ?, CURRENT_TIMESTAMP)', 'tomb-seed-' + g.id, 'students', g.id)
    await db.student.delete({ where: { id: g.id } }).catch(() => {})
  }
  if (ghosts.length) console.log('[scrub] ' + ghosts.length + ' ghost تستی از seed پاک و سنگ‌مزار شد')
} catch (e) {
  console.warn('[scrub] ghost scrub fail:', e?.message || e)
}

// دور ۱۹ — صفِ ابر خالی شروع می‌کند:
// seed کپیِ لحظه‌ایِ DB سندباکس است؛ ردیف‌های pending آن مالِ سندباکس‌اند و
// سندباکس خودش تحویلشان می‌دهد. حالا که ابر می‌تواند از مسیر پروکسیِ نمونهٔ اصلی
// بفرستد (دور ۱۹ — پروکسی دو‌سویه)، اگر همان ردیف‌ها در seed بمانند هر دو
// نمونه یک پیام را می‌فرستند (ارسال دوبل). ردیف‌های sent هم برای ابر فقط
// تاریخچهٔ کپی‌شده‌اند.
try {
  const n = await db.botOutbox.deleteMany({})
  console.log('[scrub] صف ابر خالی شد — ' + n.count + ' ردیف BotOutbox از seed حذف شد (ضد ارسال دوبل)')
} catch (e) {
  console.warn('[scrub] outbox scrub fail:', e?.message || e)
}

// دور ۱۲ — برخورد شناسهٔ نمونه: instanceId سندباکس نباید به seed نشر برود.
// نبودِ این سطر یعنی نمونهٔ ابر هویتِ سندباکس را می‌گیرد و گارد خود-پوشی
// تمام پوش‌های دو-جهته را بی‌صدا می‌اندازد — سینک می‌میرد بدون هیچ خطا.
try {
  await db.setting.delete({ where: { key: 'instanceId' } })
  console.log('[scrub] instanceId از seed حذف شد — نمونهٔ ابر هویت خودش را می‌سازد')
} catch {
  console.log('[scrub] instanceId در seed نبود — سالم')
} finally {
  await db.$disconnect()
}
