/**
 * دور ۱۲ — بازتولید زندهٔ «مسیرهای بی‌دروازه»:
 *
 * سناریوی مرگ‌بار: مالک حسابش را قفل می‌کند (دور ۹ قفل‌کردن ساخت).
 * مسیرهای محافظت‌شده ۴۰۱ می‌دهند — اما مسیرهای بی‌حافظ همان‌قدر باز می‌مانند.
 *
 * در این تست:
 *  ۱) سجاده موقتاً قفل می‌شود (passwordHash موقت)
 *  ۲) بدون کوکی: مسیر محافظت‌شده (students) → باید ۴۰۱ بدهد
 *  ۳) بدون کوکی: مسیرهای بی‌حافظ → اگر ۲۰۰/محتوای واقعی برگرداندند یعنی باگ زنده است
 *  ۴) در finally وضعیت بازِ سجاده ترمیم می‌شود
 *
 * ایمنی: SMTP تنظیم نیست (no-smtp)، درایو وصل نیست (no-op/400) — هیچ ایمیل/تخریبی رخ نمی‌دهد.
 */
import { PrismaClient } from '@prisma/client'

const BASE = process.env.BASE_URL || 'http://localhost:3000'
const db = new PrismaClient()

let pass = 0
let fail = 0
const ok = (m: string) => { pass++; console.log('  ✅ ' + m) }
const bad = (m: string) => { fail++; console.log('  ❌ ' + m) }
const check = (cond: boolean, m: string) => (cond ? ok(m) : bad(m))

async function req(method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(BASE + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
}

async function main() {
  console.log('— محیط:', BASE)

  // ——— گام ۰: وضعیت فعلی معلم باز
  const teacher = await db.teacher.findFirst({ where: { passwordHash: '-' } })
  if (!teacher) {
    console.log('⚠️ هیچ حساب بازی نیست — از قبل قفل است؛ بدون قفل موقت ادامه می‌دهیم')
  }

  // ——— گام ۱: قفل موقت
  const originalHash = teacher?.passwordHash ?? '-'
  if (teacher) {
    await db.teacher.update({
      where: { id: teacher.id },
      data: { passwordHash: 'temp-round12-lock' },
    })
    console.log('— حساب «%s» موقتاً قفل شد', teacher.name)
  }

  try {
    // ——— گام ۲: مسیر محافظت‌شده باید ۴۰۱ بدهد (کنترل منفی)
    const waitRes = await req('GET', '/api/waitlist')
    check(
      waitRes.status === 401,
      `مسیر محافظت‌شده /api/waitlist با حساب قفل‌شده ۴۰۱ می‌دهد (گرفت: ${waitRes.status})`
    )

    // ——— گام ۳: مسیرهای بی‌دروازه
    // ۳-الف: خروجی کامل — دامپ مستقیم کل دیتابیس (پیش‌فرض JSON بدون فرمت)
    const exportRes = await req('GET', '/api/export')
    const exportTxt = exportRes.status === 200 ? (await exportRes.text()).slice(0, 400) : ''
    const dbDump = exportTxt.includes('"students"') && exportTxt.includes('"email"')
    check(
      exportRes.status === 200 && dbDump,
      `🚨 /api/export بدون لاگین دامپ کامل JSON می‌دهد (${exportRes.status}، سرآیند: ${exportTxt.slice(0, 80)}…)`
    )

    // ۳-ب: وضعیت سیستم — آمارها و اطلاعات زیرساخت
    const sysRes = await req('GET', '/api/system-status')
    const sysJson: any = sysRes.status === 200 ? await sysRes.json() : {}
    check(
      sysRes.status === 200 && ('students' in sysJson || 'dbBytes' in sysJson),
      `🚨 /api/system-status بدون لاگین آمار کامل می‌دهد (گرفت: ${sysRes.status}، کلیدها: ${Object.keys(sysJson).slice(0, 6).join(',')})`
    )

    // ۳-ج: فرادادهٔ سینک
    const syncRes = await req('GET', '/api/sync/status')
    const syncJson: any = syncRes.status === 200 ? await syncRes.json() : {}
    check(
      syncRes.status === 200 && Object.keys(syncJson).length > 0,
      `🚨 /api/sync/status بدون لاگین فراداده می‌دهد (گرفت: ${syncRes.status}، کلیدها: ${Object.keys(syncJson).slice(0, 5).join(',')})`
    )

    // ۳-د: ثبت اشتراک اعلان مهاجم — کانال نشت اطلاع‌رسانی‌های استاد
    const FAKE_EP = 'https://fcm.googleapis.com/fcm/send/round12-attacker-probe-sub'
    const subRes = await req('POST', '/api/push', {
      endpoint: FAKE_EP,
      keys: { p256dh: 'round12-probe-p256dh', auth: 'round12-probe-auth' },
    })
    const leakRow = await db.pushSubscription.findUnique({ where: { endpoint: FAKE_EP } })
    check(
      subRes.status === 200 && !!leakRow,
      `🚨 /api/push اشتراک ناشناس را ثبت می‌کند — از این پس اعلان‌های استاد (نام شاگرد/تکلیف) برای مهاجم می‌رود (${subRes.status})`
    )

    // ۳-ه: ارسال ایمیل — منطق ارسال بدون لاگین اجرا می‌شود
    const anyTask = await db.task.findFirst({ include: { student: true } })
    const mailRes = await req('POST', '/api/send-email', { taskId: anyTask?.id ?? 'x' })
    const mailJson: any = mailRes.status === 200 ? await mailRes.json() : { error: 'non-200' }
    check(
      mailRes.status === 200 && mailJson.sent === false && mailJson.reason === 'no-smtp',
      `🚨 /api/send-email بدون لاگین تا آستانهٔ ارسال پیش می‌رود (گرفت: ${mailRes.status}، reason: ${mailJson.reason ?? mailJson.error ?? '?'})`
    )

    // ۳-و: قطع درایو — تخریب اتصال استاد
    const discRes = await req('POST', '/api/drive/disconnect', {})
    check(
      discRes.status === 200,
      `🚨 /api/drive/disconnect بدون لاگین اجرا می‌شود (گرفت: ${discRes.status} — چون درایو وصل نیست no-op بود؛ با اتصال وصل، توکن نابود می‌شد)`
    )

    // ۳-ز: بکاپ درایو — منطق دامپ اجرا می‌شود
    const bkRes = await req('POST', '/api/drive/backup', {})
    check(
      bkRes.status === 400,
      `🚨 /api/drive/backup بدون لاگین پردازش می‌شود (گرفت: ${bkRes.status} — ۴۰۰ چون درایو وصل نیست؛ با اتصال، دامپ کامل + رازها بالا می‌رفت)`
    )
  } finally {
    // ——— گام ۴: ترمیم
    if (teacher) {
      await db.teacher.update({ where: { id: teacher.id }, data: { passwordHash: originalHash } })
      console.log('— حساب «%s» به حالت باز ترمیم شد', teacher.name)
    }
    await db.pushSubscription.deleteMany({ where: { endpoint: { startsWith: 'https://fcm.googleapis.com/fcm/send/round12-' } } })
    console.log('— اشتراک‌های احتمالیِ پروب پاک شدند')
  }

  console.log(`\n===== دور ۱۲ (بازتولید): ${pass} موفق | ${fail} خطا =====`)
  if (fail > 0) process.exit(1)
}

main()
  .catch((e) => {
    console.error('💥', e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
