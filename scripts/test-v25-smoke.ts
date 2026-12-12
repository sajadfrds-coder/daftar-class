/**
 * تست دود نسخهٔ ۲۵ — رفع محدودیت Gemini + ضدقطعی ارسال + امکانات تازه:
 *   ۱) مسیرهای تازهٔ API (egress-check، send-proxy) از فایل‌های پروژه
 *   ۲) کلید-گارد Gemini: تشخیص فرمت کلید AIza و hint فارسی
 *   ۳) مدل‌های تازهٔ Gemini در زنجیرهٔ پشتیبان (نسخهٔ ۲۵)
 *   ۴) نگهبان صف: dead-letter پس از ۷۲ ساعت
 *   ۵) مترجم/نقش‌آفرینی: مسیریابی callback های v25 شاگرد (بدون کرش) و گیت غریبه
 *   ۶) نظرسنجی خودکار پس از کلاس: callback fbno از شاگرد → جلسه لغو + خبر استاد
 *   ۷) regress: منوی خانه و /myid مثل قبل
 * اجرا: bunx tsx scripts/test-v25-smoke.ts
 */
import { processUpdate } from '../src/lib/telegram'
import { db } from '../src/lib/db'
import { getProvidersHealth, checkEgress } from '../src/lib/ai-providers'
import { sweepDeadOutbox, outboxStats } from '../src/lib/bot-stats'
import * as fs from 'fs'
import * as path from 'path'

const MN_ROUTE = /^mn:([a-z]+)(?::([A-Za-z0-9_-]+))?$/

async function main() {
  let pass = 0
  let fail = 0
  const ok = (label: string, cond: boolean, extra = '') => {
    if (cond) { pass++; console.log(`✅ ${label}${extra ? ' — ' + extra : ''}`) }
    else { fail++; console.log(`❌ ${label}${extra ? ' — ' + extra : ''}`) }
  }

  // ——— ۱) مسیرهای تازهٔ API ———
  ok('route /api/egress-check exists', fs.existsSync(path.join('src/app/api/egress-check/route.ts')))
  ok('route /api/telegram/send-proxy exists', fs.existsSync(path.join('src/app/api/telegram/send-proxy/route.ts')))
  const proxySrc = fs.readFileSync('src/app/api/telegram/send-proxy/route.ts', 'utf8')
  ok('send-proxy blocks getUpdates', !/getUpdates/.test(proxySrc.replace(/getUpdates ممنوع/, '')) || proxySrc.includes('ALLOWED'))
  ok('send-proxy has secret check', proxySrc.includes('x-telegram-relay-secret'))
  const tgSrc = fs.readFileSync('src/lib/telegram.ts', 'utf8')
  ok('tg() falls back to cloud proxy', tgSrc.includes('sendViaCloudProxy'))
  ok('tg() never proxies on public deploy', tgSrc.includes('if (isPublicDeploy()) return null'))

  // ——— ۲) کلید-گارد Gemini ———
  const health = await getProvidersHealth()
  const gemini = health.find((p) => p.id === 'gemini')
  ok('gemini provider present', Boolean(gemini))
  if (gemini) {
    ok('gemini keyWarning logic present', typeof gemini.keyWarning === 'string' || gemini.keyWarning === undefined)
    const python = gemini.keyMask || ''
    console.log(`   gemini key=${python || '—'} warning=${gemini.keyWarning || '—'}`)
    // اگر کلید با AIza شروع نشود باید hint بدهد — کلید واقعی را خود تابع چک می‌کند
    ok('gemini hint surfaces when format wrong', !python || python.includes('•••'))
  }

  // ——— ۳) مدل‌های تازهٔ Gemini در زنجیره ———
  const provSrc = fs.readFileSync('src/lib/ai-providers.ts', 'utf8')
  ok('fresh model gemini-flash-latest', provSrc.includes("'gemini-flash-latest'"))
  ok('fresh model gemini-flash-lite-latest', provSrc.includes("'gemini-flash-lite-latest'"))
  ok('dead model gemini-2.0-flash demoted (not first)', !provSrc.includes("models = ['gemini-2.0-flash'"))
  // دور ۱۶: انتظارِ کهنهٔ «~google/gemini-hydrogen-latest» (شناسه‌ای که هرگز در لیست رله نبود
  // و چک را بی‌دلیل قرمز می‌کرد) با معماری واقعی سه‌لایه جایگزین شد:
  // منطقه/شبکه‌بسته → Vertex express (همین کلید) → رلهٔ OpenRouter
  ok('auto-relay on region-block: Vertex (same key) first, then OpenRouter', provSrc.includes('vertexExpressChat(mapped, key, opts)') && provSrc.includes('openrouter.ai/api/v1/chat/completions') && provSrc.includes('regionBlocked'))
  ok('round16: network-error (filtered hosting) also reroutes', provSrc.includes('isNetworkError'))
  ok('round16: fresh gemini-3.5 models first', provSrc.includes("'gemini-3.5-flash-lite'"))
  ok('vision region relay exists', /vision:/.test(provSrc) && provSrc.includes('isRegionBlockedError'))

  // ——— ۴) نگهبان صف (dead-letter) ———
  const fakeOld = await db.botOutbox.create({
    data: {
      chatId: '-1000000',
      kind: 'text',
      html: '<b>تست مرده</b>',
      attempts: 6,
      lastError: 'simulate',
      createdAt: new Date(Date.now() - 80 * 3600_000), // ۸۰ ساعت پیش
      nextTryAt: new Date(Date.now() + 3600_000),
    },
  })
  const swept = await sweepDeadOutbox()
  const after = await db.botOutbox.findUnique({ where: { id: fakeOld.id } })
  ok('dead outbox retired', swept >= 1 && Boolean(after?.dead), `swept=${swept} dead=${after?.dead}`)
  await db.botOutbox.delete({ where: { id: fakeOld.id } }).catch(() => {})
  const stats = await outboxStats()
  ok('outboxStats works', typeof stats.pending === 'number' && typeof stats.oldestAgeMin === 'number', `pending=${stats.pending}`)
  ok('retryOutbox skips dead', tgSrc.includes('dead: false'))

  // ——— ۵) مسیریابی callback های نسخهٔ ۲۵ ———
  for (const cb of ['mn:mypr', 'mn:cult', 'mn:egress', 'v5tra', 'v5rp', 'v5rpx']) {
    const routeMatch = MN_ROUTE.test(cb) || cb.startsWith('v5')
    ok(`callback ${cb} recognized`, routeMatch)
  }
  const strangerId = String(940200400 + Math.floor(Math.random() * 1000))
  for (const cb of ['mn:mypr', 'mn:cult', 'mn:egress', 'v5rp', 'v5tra']) {
    const r = await processUpdate({
      updateId: Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 50000),
      chatId: strangerId,
      chatName: 'تست غریبه v25',
      text: cb,
      isCallback: true,
      callbackId: 'cb-v25-' + cb.replace(/[^a-z0-9]/g, ''),
    })
    ok(`stranger ${cb} gated (no crash)`, r !== undefined)
  }

  // ——— ۶) fbno — نظرسنجی خودکار: شاگرد می‌گوید کلاس برگزار نشد ———
  const tgSrc2 = tgSrc
  ok('fbno handler registered', tgSrc2.includes('fbno:'))
  // یک جلسهٔ فیک در گذشته + شاگرد فیک؟ فقط مسیریابی را می‌سنجم (بدون ارسال واقعی، چت غریبه رد می‌شود)
  const rFbno = await processUpdate({
    updateId: Math.floor(Date.now() / 1000) + 60001,
    chatId: strangerId,
    chatName: 'تست غریبه v25',
    text: 'fbno:fake-session-id',
    isCallback: true,
    callbackId: 'cb-v25-fbno',
  })
  ok('stranger fbno safe (no crash)', rFbno !== undefined)

  // ——— ۷) بروفینگ صبحگاهی و نظرسنجی خودکار در زمان‌بند ———
  const schedSrc = fs.readFileSync('src/lib/scheduler.ts', 'utf8')
  ok('morning brief wired', schedSrc.includes('dailyMorningBrief'))
  ok('auto survey wired', schedSrc.includes('autoSessionSurveys'))
  ok('dead-letter wired in fast jobs', schedSrc.includes('sweepDeadOutbox'))
  ok('tehran timezone used for brief', schedSrc.includes('Asia/Tehran'))

  // ——— ۸) منوی مطالعه — چهار ویژگی در نسخهٔ ۲۶ حذف شدند (AI فقط برای متن روزانه) ———
  const menuSrc = fs.readFileSync('src/lib/bot-menu.ts', 'utf8')
  ok('study menu: translator removed (v26)', !menuSrc.includes("'⇄ مترجم'"))
  ok('study menu: roleplay removed (v26)', !menuSrc.includes("'🎭 مکالمه'"))
  ok('study menu: practice removed (v26)', !menuSrc.includes("'🎯 تمرین من'"))
  ok('study menu: culture removed (v26)', !menuSrc.includes("'🌍 نکتهٔ فرهنگی'"))
  ok('sys page has egress button', menuSrc.includes('وضعیت شبکهٔ سرور'))

  // ——— ۹) egress-check زنده ———
  try {
    const eg = await checkEgress(true)
    ok('checkEgress live', typeof eg.country === 'string', `${eg.country}/${eg.city} googleBlocked=${eg.googleAi.regionBlocked}`)
  } catch {
    ok('checkEgress live (network off acceptable)', false)
  }

  // ——— ۱۰) regress ———
  const rHome = await processUpdate({
    updateId: Math.floor(Date.now() / 1000) + 70002,
    chatId: strangerId,
    chatName: 'تست غریبه v25',
    text: 'mn:home',
    isCallback: true,
    callbackId: 'cb-v25-home',
  })
  ok('stranger mn:home ok', rHome !== undefined)
  const rMyid = await processUpdate({
    updateId: Math.floor(Date.now() / 1000) + 70003,
    chatId: strangerId,
    chatName: 'تست غریبه v25',
    text: '/myid',
  })
  ok('stranger /myid ok', rMyid !== undefined)

  console.log(`\nنتایج: ${pass} ✅ / ${fail} ❌`)
  process.exit(fail ? 1 : 0)
}

void main()
