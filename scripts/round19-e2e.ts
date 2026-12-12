/**
 * دور ۱۹ — سوئیت ۸چکی: پروکسیِ ارسالِ دو‌سویه (ابر → سندباکس) + پاک‌سازی seed
 *
 * ریشهٔ دور: از ۱۲-۱۲ ابر به api.telegram.org نمی‌رسد (egress ابر: reachable=false)
 * ولی طرح ۲۵ فقط جهتِ سندباکس→ابر را پوشش می‌داد؛ ارسال‌های پنلِ ابری روی خطای
 * شبکه «گذرا» علامت می‌خوردند، ردیف صف می‌شدند، «queued» به استاد برمی‌گشت و ردیف
 * هم سینک نمی‌شد و هم ارسال‌ناپذیر بود — پیام تا ابد در صفِ ابر می‌مُرد.
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { PrismaClient } from '@prisma/client'
import { sendTelegramHtml } from '../src/lib/telegram'

const prisma = new PrismaClient()
let pass = 0
let fail = 0
const ok = (m: string) => { pass++; console.log('✓ ' + m) }
const bad = (m: string) => { fail++; console.log('✗ ' + m) }
const info = (m: string) => console.log('  ' + m)

const BASE = 'http://localhost:3000'
const FAKE_CHAT = '-999000111' // چتِ غیرواقعی — تلگرام «chat not found» می‌دهد؛ هیچ پیام واقعی نمی‌رود

async function secret(): Promise<string> {
  const row = await prisma.setting.findUnique({ where: { key: 'telegram' } })
  const t = row?.value ? JSON.parse(row.value) : {}
  return String(t.webhookSecret || '')
}

async function proxyCall(secretHeader: string | null, method: string, params: Record<string, unknown>) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (secretHeader) headers['x-telegram-relay-secret'] = secretHeader
  const r = await fetch(`${BASE}/api/telegram/send-proxy`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ method, params }),
    signal: AbortSignal.timeout(20_000),
  })
  let json: Record<string, unknown> = {}
  try { json = (await r.json()) as Record<string, unknown> } catch { /* empty */ }
  return { status: r.status, json }
}

async function main() {
  const sec = await secret()

  // ——— ۱) پروکسیِ معکوس زنده است ———
  console.log('—— ۱) send-proxy سندباکس با رمز مشترک جواب می‌دهد ——')
  if (!sec) { bad('webhookSecret در DB نیست — پروکسی تنظیم‌نشده است') } else {
    const r = await proxyCall(sec, 'getMe', {})
    if (r.status === 200 && r.json?.ok === true && r.json?.result) ok('getMe از پروکسی واقعی جواب گرفت (تلگرام زنده)')
    else bad(`getMe از پروکسی: status=${r.status} ok=${r.json?.ok} — ${JSON.stringify(r.json).slice(0, 80)}`)
  }

  // ——— ۲) بدون رمز ۴۰۱ ———
  console.log('—— ۲) امنیت پروکسی ——')
  {
    const no = await proxyCall(null, 'getMe', {})
    if (no.status === 401) ok('بدون رمز: 401')
    else bad(`بدون رمز: status=${no.status}`)
    const wrong = await proxyCall('wrong-secret', 'getMe', {})
    if (wrong.status === 401) ok('رمز غلط: 401')
    else bad(`رمز غلط: status=${wrong.status}`)
  }

  // ——— ۳) getUpdates ممنوع ———
  console.log('—— ۳) مالکیت صف آپدیت حفظ می‌شود ——')
  {
    const r = await proxyCall(sec, 'getUpdates', { offset: -1 })
    if (r.status === 403) ok('getUpdates از پروکسی رد شد (403) — صف آپدیت فقط مالِ نمونهٔ اصلی')
    else bad(`getUpdates: status=${r.status}`)
  }

  // ——— ۴) getChat مجاز شد ———
  console.log('—— ۴) getChat از فهرست مجاز گذشت (syncStudentChats ابری) ——')
  {
    const r = await proxyCall(sec, 'getChat', { chat_id: FAKE_CHAT })
    if (r.status === 200 && r.json?.ok === false && /chat not found/i.test(String(r.json?.description || '')))
      ok('getChat از پروکسی گذشت و پاسخِ واقعیِ تلگرام برگشت (chat not found)')
    else if (r.status === 403) bad('getChat هنوز 403 «method not allowed» — بیلد قدیمی روی سرور؟')
    else bad(`getChat: status=${r.status} — ${JSON.stringify(r.json).slice(0, 80)}`)
  }

  // ——— ۵) شبیه‌سازی ابر: تلگرام مقطوع + حالت public deploy → ارسال از رله ———
  console.log('—— ۵) شبیه‌سازی ابر: api.telegram.org مقطوع، TELEGRAM_POLL_DISABLED=1 ——')
  const origFetch = globalThis.fetch.bind(globalThis)
  const blocked = (input: any, init?: any) => {
    const url = String(input)
    if (url.startsWith('https://api.telegram.org')) throw new TypeError('fetch failed (simulated cloud block)')
    return origFetch(input as RequestInfo, init as RequestInit | undefined)
  }
  const tRow = await prisma.setting.findUnique({ where: { key: 'telegram' } })
  const relayUrl = String(JSON.parse(tRow?.value || '{}').relayUrl || '')
  info(`رله: ${relayUrl.replace(/^https:\/\//, '').slice(0, 40)}…`)
  process.env.TELEGRAM_POLL_DISABLED = '1'
  globalThis.fetch = blocked as typeof fetch
  let viaProxy: Awaited<ReturnType<typeof sendTelegramHtml>>
  try {
    viaProxy = await sendTelegramHtml(FAKE_CHAT, 'proxy-path-test', { silent: true })
  } finally {
    delete process.env.TELEGRAM_POLL_DISABLED
    globalThis.fetch = origFetch
  }
  const errProxy = String(viaProxy?.error || '')
  if (/chat not found/i.test(errProxy))
    ok('ارسالِ «ابری» از مسیر رله→پروکسی→تلگرام گذشت — پاسخِ واقعیِ تلگرام برگشت، نه خطای شبکه')
  else if (/اتصال به تلگرام برقرار نشد/i.test(errProxy))
    bad(`مسیر پروکسی گرفته نشد — خطای شبکهٔ خام برگشت: ${errProxy.slice(0, 90)}`)
  else
    bad(`پاسخ غیرمنتظره: ok=${viaProxy?.ok} queued=${(viaProxy as any)?.queued} — ${errProxy.slice(0, 90)}`)
  if ((viaProxy as any)?.queued === true) bad('چتِ ناموجود queued شد — رفتار رگرسیون (chat not found نباید صف شود)')

  // ——— ۶) ردیف صف ساخته نشد ———
  console.log('—— ۶) هیچ ردیف صف برای چت غیرواقعی ساخته نشد ——')
  {
    const rows = await prisma.botOutbox.findMany({ where: { chatId: FAKE_CHAT } })
    if (rows.length === 0) ok('صفر ردیف — پاسخِ ناموجود صف نمی‌شود')
    else { bad(`${rows.length} ردیف ساخته شد — پاک‌سازی کن`); await prisma.botOutbox.deleteMany({ where: { chatId: FAKE_CHAT } }) }
  }

  // ——— ۷) کنترل: مسیر مستقیم سندباکس زنده ———
  console.log('—— ۷) کنترل: مسیر مستقیم سندباکس (بدون شبیه‌سازی) ——')
  {
    const r = await sendTelegramHtml(FAKE_CHAT, 'direct-control-test', { silent: true })
    if (/chat not found/i.test(String(r?.error || ''))) ok('مستقیم هم جواب می‌گیرد — پروکسی فقط روی قطع شبکه')
    else info('کنترل مستقیم: ' + String(r?.error || r?.ok).slice(0, 60))
  }

  // ——— ۸) seed انتشار با صف خالی ———
  console.log('—— ۸) scrub: صف seed خالی + poll خاموش + instanceId حذف ——')
  {
    const { existsSync } = await import('fs')
    const seedPath = '/home/z/my-project/.zcode-site/stage/db-seed/custom.db'
    if (!existsSync(seedPath)) {
      info('stage seed موجود نیست — این چک بعد از restage سبز می‌شود')
    } else {
      const { Database } = await import('bun:sqlite')
      const sdb = new Database(seedPath, { readonly: true })
      const outboxCount = sdb.prepare('SELECT COUNT(*) c FROM BotOutbox').get() as { c: number }
      const telegramRow = sdb.prepare("SELECT value FROM Setting WHERE key='telegram'").get() as { value: string } | undefined
      const instanceRow = sdb.prepare("SELECT value FROM Setting WHERE key='instanceId'").get() as { value: string } | undefined
      const t = telegramRow ? JSON.parse(telegramRow.value) : {}
      sdb.close()
      if (outboxCount.c === 0) ok('صف seed خالی است (ضد ارسال دوبل بین دو نمونه)')
      else bad(`صف seed ${outboxCount.c} ردیف دارد`)
      if (t.pollEnabled === false && t.webhookUrl == null) ok('poll خاموش + وب‌هوک پاک (رگرسیون scrub)')
      else bad(`scrub تلگرام: pollEnabled=${t.pollEnabled} webhookUrl=${t.webhookUrl}`)
      if (!instanceRow) ok('instanceId از seed حذف شده (رگرسیون دور ۱۲)')
      else bad('instanceId در seed هست!')
    }
  }

  console.log(`\nنتیجهٔ دور ۱۹: ${pass} ✓ / ${fail} ✗`)
  if (fail > 0) process.exitCode = 1
}

main().finally(() => prisma.$disconnect())
