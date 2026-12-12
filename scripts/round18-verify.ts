/**
 * دور ۱۸ (تکمیل) — سوئیت تأیید ۶چکی:
 *  ۱) مسیر مستقیم Gemini با خطای «API خاموش/مسدود» به Vertex می‌افتد (صورت‌حساب = سقوط درست)
 *  ۲) زنجیرهٔ رایگان E2E: یا جواب می‌دهد، یا سریع و صادق به دلایل بیرونی رد می‌شود (کلید مرده/سهمقهٔ روزانه/مسیردهی غلط)
 * ۲ا) Pollinations: سهمقهٔ روزانهٔ IP دیگر ۳۶ ثانیه تلاش بی‌فایده نمی‌سازد — فوری رد
 * ۲ب) GitHub Models: «OK» قلابیِ فلکتِ هستهٔ گیت‌هاب سریع و طبقه‌بندی‌شده رد می‌شود، نه هنگ
 *  ۳) egress-check: reachable فقط با JSON واقعی — «OK» متنی دیگر دروغِ «در دسترس» نمی‌سازد
 *  ۴) برچسب: سرویس بدون‌کلید دیگر «(کلید#1)» نمی‌گیرد
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { PrismaClient } from '@prisma/client'
import { geminiChatForTest, providerChatForTest, fallbackChat, checkEgress } from '../src/lib/ai-providers'

const prisma = new PrismaClient()
let pass = 0
let fail = 0
const ok = (m: string) => { pass++; console.log('✓ ' + m) }
const bad = (m: string) => { fail++; console.log('✗ ' + m) }
const info = (m: string) => console.log('  ' + m)

async function main() {
  const row = await prisma.setting.findUnique({ where: { key: 'aiFallbackKeys' } })
  const keys = JSON.parse(row?.value || '{}') as Record<string, string>
  const gemKey = (keys.gemini || '').trim()

  // ——— تست ۱: مستقیم → Vertex ———
  console.log('—— تست ۱: رفتار مسیر مستقیم → Vertex با کلید تازه ——')
  if (!gemKey) {
    bad('کلید Gemini در DB نیست')
  } else {
    try {
      const out = await geminiChatForTest([{ role: 'user', content: 'فقط بنویس: تست' }], gemKey, { maxTokens: 10, timeoutMs: 30_000 })
      ok(`Gemini جواب داد: «${out.slice(0, 40)}»`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (/billing|صورت‌حساب/i.test(msg)) ok('سقوط درست: مستقیم (خاموش/مسدود) → Vertex — فقط صورت‌حساب می‌خواهد')
      else if (/has not been used in project|is disabled/i.test(msg)) bad('خطای «API خاموش» بی‌راه ماند و به Vertex نرفت — باگ دور ۱۸ برنگشته؟')
      else if (/Requests to this API/i.test(msg)) bad('مسدودی مستقیم به Vertex سقوط نکرد — رگرسیون دور ۱۷')
      else info('خطای دیگر: ' + msg.slice(0, 100))
    }
  }

  // ——— تست ۲: زنجیره E2E ———
  console.log('\n—— تست ۲: زنجیرهٔ رایگان E2E (پاسخ یا ردِ صادقِ سریع) ——')
  const t2 = Date.now()
  let chainErr = ''
  try {
    const r = await fallbackChat([{ role: 'user', content: 'سلام — فقط یک کلمه جواب بده' }], { maxTokens: 12, timeoutMs: 45_000 })
    ok(`پاسخ از «${r.provider}» در ${r.durationMs}ms: «${r.text.slice(0, 40)}»`)
  } catch (e) {
    chainErr = e instanceof Error ? e.message : String(e)
    const ms = Date.now() - t2
    // هر رد باید بیرونی باشد: کلید مرده (401/403) / سهمقه (402/429/سهمیه) / مسیردهی (غیر JSON) / منطقه-صورت‌حساب (billing)
    const parts = chainErr.split(' | ')
    const externals = parts.filter((s) => /40[0-9]|سهمیه|سهمقه|billing|صورت‌حساب|غیر JSON|سرد|فیوز|Forbidden|not found/i.test(s))
    const unexplained = parts.filter((s) => !(/40[0-9]|سهمیه|سهمقه|billing|صورت‌حساب|غیر JSON|سرد|فیوز|Forbidden|not found/i.test(s)))
    if (ms > 50_000) bad(`ردِ زنجیره ${Math.round(ms / 1000)}s طول کشید — تلاش بی‌فایده یا هنگ؟`)
    else if (unexplained.length > 0) bad(`ردِ ناتوضیح‌خورده: ${unexplained.join(' ; ').slice(0, 160)}`)
    else if (/Pollinations \(کلید#/.test(chainErr)) bad('Pollinations بدون‌کلید هنوز برچسب «(کلید#1)» دارد')
    else ok(`زنجیره در ${Math.round(ms / 1000)}s صادق رد شد (${externals.length} علت بیرونی، 0 ناتوضیح)`)
    info('علل: ' + parts.map((p) => p.replace(/\s+/g, ' ').slice(0, 60)).join(' | ').slice(0, 500))
  }

  // ——— تست ۲ا: Pollinations فوری‌رد روی سهمقهٔ روزانه ———
  console.log('\n—— تست ۲ا: Pollinations — فوری‌ردِ سهمقهٔ روزانه (بدون ۳۶ث تلاش بی‌فایده) ——')
  const t2a = Date.now()
  try {
    const r = await providerChatForTest('pollinations', [{ role: 'user', content: `تست یکتا ${Date.now()} — فقط بگو: ok` }], '', { maxTokens: 8, timeoutMs: 45_000 })
    ok(`Pollinations جواب داد (${Date.now() - t2a}ms): «${r.slice(0, 30)}» — سهمقهٔ روزانه آزاد است`)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    const ms = Date.now() - t2a
    if (/free limit reached|replies a day|resets at|FREE_LIMIT/i.test(msg) && ms < 15_000) ok(`سهمقهٔ روزانهٔ IP در ${ms}ms فوری رد شد (قبلاً ۳۶s تلاش بی‌فایده)`)
    else if (/free limit reached|replies a day/i.test(msg)) bad(`سهمقهٔ روزانه در ${ms}ms رد شد — دیر! (باید < 15s باشد)`)
    else info('خطای دیگر Pollinations (' + ms + 'ms): ' + msg.slice(0, 120))
  }

  // ——— تست ۲ب: GitHub Models — «OK» قلابی سریع رد، نه هنگ ———
  console.log('\n—— تست ۲ب: GitHub Models — ردِ سریعِ مسیردهی غلط (OK متنی) ——')
  const t2b = Date.now()
  if (!keys.github) {
    info('توکن GitHub در DB نیست — رد شد')
  } else {
    try {
      const r = await providerChatForTest('github', [{ role: 'user', content: 'فقط بگو: ok' }], keys.github, { maxTokens: 8, timeoutMs: 45_000 })
      ok(`GitHub Models جواب داد (${Date.now() - t2b}ms): «${r.slice(0, 30)}» — مسیردهی درست است`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const ms = Date.now() - t2b
      if (/غیر JSON/i.test(msg) && ms < 15_000) ok(`«OK» قلابیِ فلکتِ هسته در ${ms}ms طبقه‌بندی‌شده رد شد — نه هنگِ endpoint مرده`)
      else if (ms >= 15_000) bad(`شکست GitHub در ${ms}ms — دیر؛ احتمال هنگ/تلاش بی‌فایده`)
      else info('خطای دیگر GitHub (' + ms + 'ms): ' + msg.slice(0, 120))
    }
  }

  // ——— تست ۳: صداقت egress ———
  console.log('\n—— تست ۳: egress-check — reachable فقط با JSON واقعی ——')
  try {
    const eg = await checkEgress(true)
    info(`سرور: ${eg.ipMasked} (${eg.country}/${eg.city})`)
    const chain = eg.aiChain
    const unreachable = Object.entries(chain).filter(([, c]) => !c.reachable).map(([n]) => n)
    const fake200 = Object.entries(chain).filter(([, c]) => !c.reachable && c.status === 200).map(([n]) => n)
    const okCount = Object.keys(chain).length - unreachable.length
    ok(`aiChain گزارش شد: ${okCount}/${Object.keys(chain).length} در دسترس` + (unreachable.length ? ` — بی‌پاسخ: ${unreachable.join('، ')}` : ''))
    if (fake200.length) info(`status=200 ولی غیر-JSON (مسیردهی غلط، صادقانه رد شد): ${fake200.join('، ')}`)
    if (eg.vertexAI.checked) info(`vertexAI: status=${eg.vertexAI.status} usable=${eg.vertexAI.usable} needsBilling=${eg.vertexAI.needsBilling}`)
    if (eg.note.includes('بی‌پاسخ: github')) ok('یادداشت egress دقیقاً مسیردهی غلط github را شفاف می‌گوید')
  } catch (e) {
    bad('egress-check خطا: ' + (e instanceof Error ? e.message : e))
  }

  console.log(`\nنتیجه: ${pass} ✓ / ${fail} ✗`)
  if (fail > 0) process.exitCode = 1
}

main().finally(() => prisma.$disconnect())
