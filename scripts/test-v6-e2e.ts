/**
 * تست سرتاسری نسخهٔ ۶ روی سرور زندهٔ production (پورت 3000):
 *
 * ۱) teacherChatId موقتاً به یک چت جعلی تغییر می‌کند (پیام‌ها به «chat not found» می‌خورند —
 *    هیچ پیام واقعی به استاد/شاگرد واقعی نمی‌رود)
 * ۲) کل جریان «ثبت کلاس از ربات» از مسیر واقعی وب‌هوک اجرا می‌شود:
 *    /panel → v6:session_new → انتخاب شاگرد → «فردا ساعت 17:30» → مدت ۶۰ → موضوع
 * ۳) تایید کلاس توسط شاگرد با دکمهٔ scon شبیه‌سازی می‌شود
 * ۴) همه‌چیز پاکسازی و تنظیمات برگردانده می‌شود
 *
 * اجرا: bun run scripts/test-v6-e2e.ts
 */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()
const BASE = 'http://localhost:3000'

const FAKE_TEACHER = '-999000222'
const FAKE_STUDENT = '-999000111'

let updateId = Math.floor(Date.now() / 1000)

async function getTelegramSettings() {
  const row = await db.setting.findUnique({ where: { key: 'telegram' } })
  return row ? JSON.parse(row.value) : null
}

async function patchTelegram(patch: Record<string, unknown>) {
  const cur = await getTelegramSettings()
  await db.setting.update({
    where: { key: 'telegram' },
    data: { value: JSON.stringify({ ...cur, ...patch }) },
  })
}

/** ارسال آپدیت جعلی به وب‌هوکِ همین سرور — مثل کاری که تلگرام می‌کند */
async function sendUpdate(payload: unknown): Promise<void> {
  const r = await fetch(`${BASE}/api/telegram/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-telegram-bot-api-secret-token': (await getTelegramSettings()).webhookSecret || '',
    },
    body: JSON.stringify(payload),
  })
  if (r.status !== 200) throw new Error(`webhook HTTP ${r.status}`)
}

async function sendText(chatId: string, text: string): Promise<void> {
  await sendUpdate({
    update_id: ++updateId,
    message: {
      message_id: updateId,
      text,
      chat: { id: Number(chatId), first_name: 'تست' },
    },
  })
}

async function sendCallback(chatId: string, data: string): Promise<void> {
  await sendUpdate({
    update_id: ++updateId,
    callback_query: {
      id: `cb-test-${updateId}`,
      data,
      message: { message_id: updateId, chat: { id: Number(chatId) } },
      from: { first_name: 'تست' },
    },
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** انتظار برای یک شرط در دیتابیس (پردازش وب‌هوک async است) */
async function waitFor(label: string, cond: () => Promise<boolean>, timeoutMs = 15000): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await cond()) {
      console.log(`  ✓ ${label}`)
      return true
    }
    await sleep(700)
  }
  console.log(`  ✗ TIMEOUT: ${label}`)
  return false
}

async function main() {
  console.log('== آماده‌سازی ==')
  const original = await getTelegramSettings()
  if (!original?.webhookSecret) throw new Error('وب‌هوک تنظیم نشده — تست ممکن نیست')

  // شاگرد موقت
  const student = await db.student.create({
    data: {
      name: 'تست موقت v6',
      level: 'A1',
      token: 'testtoken' + Date.now(),
      parentToken: 'ptest' + Date.now(),
      telegramChatId: FAKE_STUDENT,
    },
  })
  console.log('شاگرد موقت ساخته شد:', student.id)

  // معلم موقت (جعلی)
  await patchTelegram({ teacherChatId: FAKE_TEACHER })
  console.log('teacherChatId موقتاً چت جعلی شد؛ ۶۵ ثانیه صبر برای انقضای کش تنظیمات سرور…')
  await sleep(65_000)

  let ok = true

  // ——— ۱) /panel ———
  console.log('\n== گام ۱: /panel ==')
  await sendText(FAKE_TEACHER, '/panel')
  await sleep(2500) // ارسال منو به چت جعلی — بی‌صدا شکست می‌خورد؛ فقط crash نبودنش مهم است
  console.log('  ✓ /panel پردازش شد (بدون خطای سرور)')

  // ——— ۲) ثبت کلاس ———
  console.log('\n== گام ۲: جریان ثبت کلاس ==')
  await sendCallback(FAKE_TEACHER, 'v6:session_new')
  await sleep(2000)
  await sendCallback(FAKE_TEACHER, `v6:spick:session:${student.id}`)
  await sleep(2000)
  await sendText(FAKE_TEACHER, 'فردا ساعت 17:30')
  await sleep(2500)
  await sendCallback(FAKE_TEACHER, 'v6:sdur:60')
  await sleep(2000)
  await sendText(FAKE_TEACHER, 'گرامر pretérito + مکالمه')
  // دور ۱۷ — خوابِ ثابتِ ۲ث با پردازشِ پس‌زمینهٔ سرور مسابقه می‌داد: هر پیامِ
  // چتِ جعلی یک رفت‌وبرگشتِ واقعیِ ناموفق به تلگرام دارد (~۱-۲ث) و موازیِ مرتب
  // آپدیت‌ها را یکی‌یکی می‌چیند؛ زیرِ بارِ شبکهٔ HK جلسه گاهی دیرتر از ۲ث ساخته
  // می‌شد (شاهدِ زنده: رخدادِ «ثبت کلاس از ربات» در لاگ درستِ پسِ چکِ سوئیت).
  // پرس‌وجو جایگزینِ خواب شد — تا ۴۵ث صبر می‌کند.
  const sessionArrived = await waitFor(
    'جلسه در دیتابیس ساخته شد',
    async () => Boolean(await db.session.findFirst({ where: { studentId: student.id } })),
    150_000
  )
  if (!sessionArrived) ok = false

  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(17, 30, 0, 0)

  const session = await db.session.findFirst({
    where: { studentId: student.id },
    orderBy: { createdAt: 'desc' },
  })
  if (session) {
    const d = session.date
    const dateOk = Math.abs(d.getTime() - tomorrow.getTime()) < 5 * 60_000
    console.log(`  ${dateOk ? '✓' : '✗'} جلسه ساخته شد: ${d.toISOString()} (منتظر فردا 17:30)`)
    console.log(`  ${session.durationMin === 60 ? '✓' : '✗'} مدت: ${session.durationMin}`)
    console.log(`  ${session.topics === 'گرامر pretérito + مکالمه' ? '✓' : '✗'} موضوع: ${session.topics}`)
    console.log(`  ${session.status === 'held' && session.billable ? '✓' : '✗'} وضعیت: ${session.status} / قابل‌صورت‌حساب: ${session.billable}`)
    ok = ok && dateOk && session.durationMin === 60

    // ——— ۳) تایید شاگرد ———
    console.log('\n== گام ۳: تایید کلاس توسط شاگرد (دکمه scon) ==')
    // شبیه‌سازیِ کارت ارسال‌شده:
    await db.session.update({ where: { id: session.id }, data: { confirmStatus: 'pending' } })
    await sendCallback(FAKE_STUDENT, `scon:${session.id}`)
    const confirmed = await waitFor(
      'confirmStatus = confirmed',
      async () => {
        const s = await db.session.findUnique({ where: { id: session.id } })
        return s?.confirmStatus === 'confirmed' && Boolean(s?.confirmAnswerAt)
      }
    )
    ok = ok && confirmed

    // ——— ۳ب) رد تایید از چت دیگر (امنیت) ———
    await db.session.update({ where: { id: session.id }, data: { confirmStatus: 'pending', confirmAnswerAt: null } })
    await sendCallback('-999000333', `scon:${session.id}`)
    await sleep(2500)
    const s2 = await db.session.findUnique({ where: { id: session.id } })
    console.log(`  ${s2?.confirmStatus === 'pending' ? '✓' : '✗'} امنیت: چت غریبه نتوانست تایید کند (${s2?.confirmStatus})`)
    ok = ok && s2?.confirmStatus === 'pending'
  } else {
    console.log('  ✗ جلسه ساخته نشد!')
    ok = false
  }

  console.log('\n== پاکسازی ==')
  // دور ۱۴ — حذف خام بدون سنگ‌مزار، شاگرد را از طریق pull ابر زنده می‌کرد (۳ ghost «تست موقت v6»)
  const { entombStudentCascade } = await import('@/lib/tombstones')
  await entombStudentCascade(student.id).catch(() => {})
  await db.student.delete({ where: { id: student.id } }).catch(() => {})
  // دور ۷ — ردیف‌های صف اعلانِ چت‌های ساختگی را پاک کن؛ در دیتابیس زنده نمانند
  await db.botOutbox.deleteMany({ where: { chatId: { in: [FAKE_TEACHER, FAKE_STUDENT] } } }).catch(() => {})
  await patchTelegram({ teacherChatId: original.teacherChatId })
  const restored = await getTelegramSettings()
  console.log('  ✓ شاگرد موقت حذف شد (جلسه‌اش هم cascade شد)')
  console.log(`  ${restored?.teacherChatId === original.teacherChatId ? '✓' : '✗'} teacherChatId برگردانده شد`)

  console.log(`\n${ok ? '🎉 همهٔ تست‌های سرتاسری نسخهٔ ۶ پاس شد' : '⚠️ برخی تست‌ها شکست خورد'}`)
  await db.$disconnect()
  process.exit(ok ? 0 : 1)
}

main().catch(async (e) => {
  console.error('خطای تست:', e)
  // پاکسازی اضطراری
  try {
    const { entombStudentCascade } = await import('@/lib/tombstones')
    const left = await db.student.findMany({ where: { name: 'تست موقت v6' }, select: { id: true } })
    for (const st of left) { await entombStudentCascade(st.id).catch(() => {}); await db.student.delete({ where: { id: st.id } }).catch(() => {}) }
    await db.botOutbox.deleteMany({ where: { chatId: { in: [FAKE_TEACHER, FAKE_STUDENT] } } }).catch(() => {})
    const original = await getTelegramSettings()
    if (original?.teacherChatId === FAKE_TEACHER) {
      // اگر برگردانده نشده، مقدار قبلی را از لاگ دستی نمی‌دانیم — هشدار بده
      console.error('⚠️ توجه: teacherChatId هنوز جعلی است!')
    }
  } catch {}
  process.exit(1)
})
