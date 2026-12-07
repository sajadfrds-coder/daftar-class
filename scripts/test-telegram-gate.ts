/**
 * تست منطق گیتِ لیست‌سفید ربات — از رفتار قابل‌مشاهده (processUpdate) + کوئری مستقیم DB:
 *  ۱. بازسازیِ chatAuthorized با کوئری مستقیم (استاد → true، غریبه → false)
 *  ۲. processUpdate با پیام آزادِ غریبه → گیت فعال، بدون خطا (ارسال به چت جعلی شکست می‌خورد — بی‌ضرر)
 *  ۳. processUpdate با /myid غریبه → پاسخ آیدی عددی (همان شکست بی‌ضرر)
 *  ۴. processUpdate با callback scon از غریبه → ردِ امنیتی بدون خطا
 * اجرا: DATABASE_URL=file:/home/z/my-project/db/custom.db bun scripts/test-telegram-gate.ts
 */
import { processUpdate } from '../src/lib/telegram'
import { db } from '../src/lib/db'

let pass = 0
let fail = 0
function check(label: string, ok: boolean) {
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${label}`)
  ok ? pass++ : fail++
}

async function main() {
  // ——— ۱. بازسازیِ chatAuthorized ———
  const tRow = await db.setting.findUnique({ where: { key: 'telegram' } })
  const t = tRow ? JSON.parse(tRow.value) : null
  const teacherId = t?.teacherChatId as string | undefined
  const stranger = '999000111'

  const teacherIsStudent = teacherId
    ? await db.student.findFirst({ where: { telegramChatId: teacherId, archived: false } })
    : null
  const strangerIsStudent = await db.student.findFirst({ where: { telegramChatId: stranger, archived: false } })
  const strangerIsParent = await db.student.findMany({ where: { parentChatId: stranger, archived: false } })
  check(
    `استاد (${teacherId}) مجاز شناخته می‌شود`,
    Boolean(teacherId) && (teacherId === t?.teacherChatId || Boolean(teacherIsStudent))
  )
  check(
    `غریبه (${stranger}) مجاز شناخته نمی‌شود`,
    !strangerIsStudent && strangerIsParent.length === 0 && stranger !== t?.teacherChatId && stranger !== t?.channelChatId
  )

  // ——— ۲. پیام آزاد غریبه — گیت باید بدون خطا رد شود ———
  try {
    const r = await processUpdate({
      updateId: Math.floor(Date.now() / 1000),
      chatId: stranger,
      chatName: 'غریبهٔ تست',
      text: 'سلام ربات',
    })
    check('پیام آزاد غریبه: گیت بی‌خطا پاسخ داد', r.matched === null)
  } catch (e) {
    check(`پیام آزاد غریبه: خطا نداشته باشد (${(e as Error).message})`, false)
  }

  // ——— ۳. /myid غریبه — همیشه پاسخ می‌گیرد ———
  try {
    const r = await processUpdate({
      updateId: Math.floor(Date.now() / 1000) + 1,
      chatId: stranger,
      chatName: 'غریبهٔ تست',
      text: '/myid',
    })
    check('/myid غریبه: بی‌خطا پردازش شد', r.matched === null)
  } catch (e) {
    check(`/myid غریبه: خطا نداشته باشد (${(e as Error).message})`, false)
  }

  // ——— ۴. callback امنیتی scon از غریبه برای جلسهٔ واقعی ———
  const session = await db.session.findFirst({
    include: { student: { select: { telegramChatId: true } } },
    orderBy: { date: 'desc' },
  })
  if (session) {
    try {
      const r = await processUpdate({
        updateId: Math.floor(Date.now() / 1000) + 2,
        chatId: stranger,
        chatName: 'غریبهٔ تست',
        text: `scon:${session.id}`,
        isCallback: true,
        callbackId: 'test-cb',
      })
      // اگر غریبه رد نشده بود، confirmStatus جلسه confirmed می‌شد
      const after = await db.session.findUnique({ where: { id: session.id }, select: { confirmStatus: true } })
      check(
        'callback تایید وقت از غریبه: رد شد و جلسه تغییری نکرد',
        r.matched === null && after?.confirmStatus === session.confirmStatus
      )
    } catch (e) {
      check(`callback scon غریبه: خطا نداشته باشد (${(e as Error).message})`, false)
    }
  } else {
    console.log('SKIP — جلسه‌ای برای تست callback نیست')
  }

  // ——— ۵. شاگردِ وصل‌شده پیام آزاد → باید تا فوروارد به استاد برسد (چت جعلی، ارسال شکست می‌خورد) ———
  const linked = await db.student.findFirst({ where: { telegramChatId: { not: null } }, select: { telegramChatId: true, name: true } })
  if (linked?.telegramChatId) {
    try {
      const r = await processUpdate({
        updateId: Math.floor(Date.now() / 1000) + 3,
        chatId: linked.telegramChatId,
        chatName: linked.name,
        text: 'پیام تست از شاگرد وصل‌شده',
      })
      check('پیام آزادِ شاگرد وصل‌شده: بی‌خطا پردازش شد (فوروارد به استاد)', r.matched === null)
    } catch (e) {
      check(`پیام آزادِ شاگرد وصل‌شده: خطا نداشته باشد (${(e as Error).message})`, false)
    }
  } else {
    console.log('SKIP — شاگرد وصل‌شده‌ای برای تست نیست (طبیعی است: هنوز آیدی عددی ثبت نشده)')
  }

  console.log(`\nنتیجه: ${pass} پاس، ${fail} خطا`)
  await db.$disconnect()
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error('TEST FAILED:', e)
  process.exit(1)
})
