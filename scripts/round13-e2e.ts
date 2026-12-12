/**
 * دور ۱۳ از ۲۰ — سوئیت e2e: ضد-اسپام چندلایه
 *
 * حادثهٔ ۲۰۲۶-۱۲-۱۲: استاد واقعی در یک صبح ۳ نسخهٔ «بروفینگ صبح» +
 * ۱ هضم هفتگی + ۶ پیام تستی «آزمون دور۶ تحویل شد» روی گوشی‌اش گرفت.
 * این سوئیت هر سه لایهٔ اصلاح‌شده را راستی‌آزمایی می‌کند:
 *  ۱) ادعای اتمیک پرچم‌های روزانه/هفتگی (claimSettingFlag — CAS)
 *  ۲) فرّار بودن پرچم‌های سینک‌شدهٔ جاافتاده (morningBriefDay / aiTeacherDigestWeek)
 *  ۳) گارد مصنوع تست در sendCore (تست به چت استاد نمی‌رود)
 *  ۴) بهداشت صف: ادغام تکرارها + انقضای بروفینگ بی‌وقت + پاک‌سازی پیش از تولید
 *
 * اجرا: bun scripts/round13-e2e.ts  (سرور لازم نیست ولی DB زنده لازم است)
 */
import { db } from '@/lib/db'
import { claimSettingFlag, getSetting } from '@/lib/settings'
import { isVolatileSettingKey } from '@/lib/sync'
import {
  sendTelegramHtml,
  MORNING_BRIEF_PREFIX,
  collapseDuplicateOutbox,
  expireStaleMorningBriefs,
  purgePendingBriefs,
} from '@/lib/telegram'

const FAKE = '9907700113' // چت جعلی — هرگز کاربر واقعی نیست
let pass = 0
let fail = 0
const fails: string[] = []
function check(ok: boolean, label: string, extra = '') {
  if (ok) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    fails.push(`${label} ${extra}`)
    console.log(`  ✗ ${label} — ${extra}`)
  }
}

async function main() {
  // ============ ۰) شناسهٔ این اجرا برای تفکیک ردیف‌های تست ============
  const runTag = `r13-${Date.now().toString(36)}`
  const markerHtml = (tag: string) => `🧪 ردیف تست دور۱۳ ${tag}`

  console.log('===== دور ۱۳: ضد-اسپام چندلایه =====')

  // ============ ۱) ادعای اتمیک پرچم (CAS) ============
  {
    const key = `testClaim.${runTag}`
    await db.setting.deleteMany({ where: { key } }).catch(() => {})
    // دو ادعای هم‌زمان — فقط یکی باید ببرد
    const [a, b] = await Promise.all([claimSettingFlag(key, 'v1'), claimSettingFlag(key, 'v1')])
    check(a !== b && (a || b), 'ادعای هم‌زمان: دقیقاً یک برنده', `a=${a} b=${b}`)
    // ادعای مجدد با همان مقدار → باخته
    check((await claimSettingFlag(key, 'v1')) === false, 'ادعای مجدد همان دوره: رد')
    // مقدار تازه → CAS برمی‌چرخاند
    check((await claimSettingFlag(key, 'v2')) === true, 'چرخش دورهٔ تازه: برد')
    check((await claimSettingFlag(key, 'v2')) === false, 'دورهٔ تازه دوباره: رد')
    await db.setting.deleteMany({ where: { key } }).catch(() => {})
  }

  // ============ ۲) پرچم‌های فرّار سینک ============
  {
    check(isVolatileSettingKey('morningBriefDay'), 'morningBriefDay فرّار است (ضد-اکوی سینک)')
    check(isVolatileSettingKey('aiTeacherDigestWeek'), 'aiTeacherDigestWeek فرّار است')
    check(!isVolatileSettingKey('teacherName'), 'teacherName فرّار نیست (کلید عادی سالم')
    // همهٔ پرچم‌های خواهر هم فرّار — اگر روزی پرچم تازه‌ای اضافه شد همین‌جا بشکند
    for (const k of ['lastBirthdayDay', 'lastStreakGuardDay', 'aiParentReportWeek']) {
      check(isVolatileSettingKey(k), `پرچم خواهر ${k} فرّار می‌ماند`)
    }
  }

  // ============ ۳) گارد مصنوع تست: به چت استاد نمی‌رسد ============
  {
    const tg = await getSetting<{ botToken?: string; teacherChatId?: string }>('telegram')
    const teacherChat = tg?.teacherChatId
    check(!!teacherChat, 'chatId استاد برای گارد موجود است')
    if (teacherChat) {
      // (الف) متن مصنوع تست به چت استاد → مسدود، بدون هیچ فراخوان تلگرام
      const rBlocked = await sendTelegramHtml(
        teacherChat,
        `📊 <b>آزمون تحویل شد</b>\nداور۶ تعارض — «آزمون دور۶»\nنمرهٔ خودکار: <b>100/100</b>`
      )
      check(
        !rBlocked.ok && rBlocked.error === 'test-artifact-blocked',
        'مصنوع تست به چت استاد: مسدود',
        JSON.stringify(rBlocked).slice(0, 90)
      )
      // (ب) همان متن به چت جعلی → گارد فعال نمی‌شود (چت جعلی اصلاً کاربر واقعی نیست)
      const rFake = await sendTelegramHtml(FAKE, `📊 «آزمون دور۶» تحویل شد — ${runTag}`).catch(() => null)
      check(
        !rFake || rFake.error !== 'test-artifact-blocked',
        'گارد فقط چت استاد را هدف می‌گیرد (چت جعلی عبور می‌کند)',
        JSON.stringify(rFake || {}).slice(0, 80)
      )
      // توجه: متنِ بدون مارکر به چت استاد عمداً تست نمی‌شود — حتی یک پیام
      // آزمایشی به کاربر واقعی نمی‌فرستیم (همان خطی که این سوئیت محافظش است)
    }
  }

  // ============ ۴) گارد: ردیف صف هم ساخته نمی‌شود ============
  {
    const tg = await getSetting<{ teacherChatId?: string }>('telegram')
    if (tg?.teacherChatId) {
      await db.botOutbox.deleteMany({ where: { chatId: tg.teacherChatId, html: { contains: 'دور۶' } } }).catch(() => {})
      await sendTelegramHtml(
        tg.teacherChatId,
        `📊 <b>آزمون تحویل شد</b>\nداور۶ تعارض — «آزمون دور۶» ${runTag}`
      ).catch(() => {})
      const leaked = await db.botOutbox.count({
        where: { chatId: tg.teacherChatId, html: { contains: runTag } },
      })
      check(leaked === 0, 'ردیف صف برای مصنوع مسدود ساخته نشد', `count=${leaked}`)
    }
  }

  // ============ ۵) ادغام تکرارهای صف ============
  {
    const html = markerHtml(`dup-${runTag}`)
    const future = new Date(Date.now() + 3600_000) // تا سرورِ زنده وسط تست نفرستد
    for (let i = 0; i < 3; i++) {
      await db.botOutbox.create({ data: { chatId: FAKE, kind: 'text', html, nextTryAt: future } })
    }
    await db.botOutbox.create({ data: { chatId: FAKE, kind: 'text', html: markerHtml(`uniq-${runTag}`), nextTryAt: future } })
    await db.botOutbox.create({ data: { chatId: FAKE, kind: 'file', html, caption: 'x', nextTryAt: future } })
    const removed = await collapseDuplicateOutbox()
    check(removed === 2, 'سه نسخهٔ تکراری → یکی ماند (۲ حذف)', `removed=${removed}`)
    // شمارش فقط ردیف‌های text — ردیفِ file با همان html عمداً جدا می‌ماند
    // (نوعِ متفاوت، رفتار تحویلِ متفاوت؛ ادغامشان معنا ندارد)
    const left = await db.botOutbox.count({ where: { chatId: FAKE, kind: 'text', html: markerHtml(`dup-${runTag}`) } })
    check(left === 1, 'یک نسخهٔ سالم باقی است', `left=${left}`)
    await db.botOutbox.deleteMany({ where: { chatId: FAKE, html: { contains: runTag } } }).catch(() => {})
  }

  // ============ ۶) انقضای بروفینگ بی‌وقت ============
  {
    const briefHtml = MORNING_BRIEF_PREFIX + ` — نسخهٔ تست ${runTag}`
    const future = new Date(Date.now() + 3600_000)
    await db.botOutbox.create({ data: { chatId: FAKE, kind: 'text', html: briefHtml, nextTryAt: future } })
    await expireStaleMorningBriefs()
    const row = await db.botOutbox.findFirst({ where: { chatId: FAKE, html: briefHtml } })
    const hourTehran =
      Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tehran', hour: '2-digit', hour12: false }).format(new Date())) % 24
    if (hourTehran >= 13) {
      check(row?.dead === true && row?.lastError === 'پنجرهٔ بروفینگ صبح گذشته', 'بعد از ۱۳ تهران: بروفینگ معلق منقضی', `dead=${row?.dead}`)
    } else {
      check(row?.dead === false, 'قبل از ۱۳ تهران: بروفینگ معلق زنده می‌ماند (هنوز پنجره است)', `dead=${row?.dead}`)
    }
    await db.botOutbox.deleteMany({ where: { chatId: FAKE, html: briefHtml } }).catch(() => {})
  }

  // ============ ۷) پاک‌سازی پیش از تولید ============
  {
    const chat = '9907700119'
    const future = new Date(Date.now() + 3600_000)
    await db.botOutbox.create({ data: { chatId: chat, kind: 'text', html: MORNING_BRIEF_PREFIX + ` قدیمی ${runTag}`, nextTryAt: future } })
    await db.botOutbox.create({ data: { chatId: chat, kind: 'text', html: MORNING_BRIEF_PREFIX + ` قدیمی‌تر ${runTag}`, nextTryAt: future } })
    const purged = await purgePendingBriefs(chat)
    check(purged === 2, 'بروفینگ تازه، دو نسخهٔ معلق قدیمی را حذف کرد', `purged=${purged}`)
  }

  // ============ ۸) میراث: صف واقعی پاک است (بدون ردیف تستی باقی‌مانده) ============
  {
    const staleTests = await db.botOutbox.count({ where: { OR: [{ html: { contains: 'دور۶' } }, { caption: { contains: 'دور۶' } }] } })
    check(staleTests === 0, 'هیچ ردیف «دور۶» در صف واقعی نمانده', `count=${staleTests}`)
    const pending = await db.botOutbox.findMany({ where: { sentAt: null, dead: false } })
    check(
      pending.every((r) => !r.html?.includes(runTag)),
      'ردیف تستی این اجرا در صف باقی نمانده',
      JSON.stringify(pending.map((r) => r.id)).slice(0, 80)
    )
  }

  console.log(`\n===== دور ۱۳: ${pass} موفق | ${fail} خطا =====`)
  if (fails.length) fails.forEach((f) => console.log('  ✗ ' + f.slice(0, 140)))
}

main()
  .catch((e) => {
    console.error('SUITE ERROR:', e)
    process.exitCode = 1
  })
  .finally(async () => {
    try {
      await db.$disconnect()
    } catch {}
  })
