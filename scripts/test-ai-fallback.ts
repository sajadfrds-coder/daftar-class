/**
 * تست زنجیرهٔ پشتیبان هوش مصنوعی (نسخهٔ ۱۳) — دسامبر ۲۰۲۶
 *
 *  ۱) fallbackChat مستقیم → باید بدون هیچ کلیدی از Pollinations جواب بگیرد
 *  ۲) probeProviders → تست همهٔ سرویس‌های آماده (فقط Pollinations بدون کلید)
 *  ۳) aiComplete کامل → موتور اصلی z-ai (اگر جواب بدهد zai، وگرنه پشتیبان)
 *  ۴) ماسک کلیدها → هرگز مقدار خام نباید برگردد
 *
 * اجرا: DATABASE_URL=file:/home/z/my-project/db/custom.db bun scripts/test-ai-fallback.ts
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { fallbackChat, probeProviders, getProvidersHealth, saveFallbackKeys, maskFallbackKeys } from '../src/lib/ai-providers'
import { aiComplete } from '../src/lib/ai'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name} ${extra}`) }
}

async function main() {
  console.log('\n=== ۱) زنجیرهٔ پشتیبان بدون هیچ کلیدی (Pollinations) ===')
  try {
    const fb = await fallbackChat(
      [
        { role: 'system', content: 'فقط فارسی جواب بده.' },
        { role: 'user', content: 'سلام — فقط بنویس: تست موفق' },
      ],
      { maxTokens: 30, timeoutMs: 45_000 }
    )
    console.log(`  پاسخ از «${fb.provider}» در ${fb.durationMs}ms: ${fb.text.slice(0, 60)}`)
    check('پشتیبان بدون کلید جواب داد', Boolean(fb.text))
    check('تأمین‌کننده = pollinations', fb.provider === 'pollinations')
  } catch (e) {
    check('پشتیبان بدون کلید جواب داد', false, e instanceof Error ? e.message.slice(0, 120) : '')
  }

  console.log('\n=== ۲) probe همهٔ سرویس‌های آماده ===')
  const probed = await probeProviders()
  const poll = probed.find((p) => p.id === 'pollinations')
  console.log(`  سرویس‌های آماده: ${probed.filter((p) => p.configured).map((p) => p.id).join(', ')}`)
  check('Pollinations در پروب موفق بود', Boolean(poll?.lastOkAt), `خطا: ${poll?.lastError ?? '—'}`)
  check('سرویس بدون کلید همچنان configured=true', poll?.configured === true)
  check('فقط سرویس‌های بدون کلید فعال‌اند (کلیدی ذخیره نشده)', probed.filter((p) => p.configured).every((p) => p.keyless))

  console.log('\n=== ۳) سلامت و ماسک کلیدها ===')
  const health = await getProvidersHealth()
  check('۸ سرویس تعریف شده', health.length === 8, `تعداد: ${health.length}`)
  const masked = maskFallbackKeys({ groq: 'gsk-FAKE-1234567890abcd' } as never)
  check('کلید ماسک می‌شود (خام برنمی‌گردد)', String((masked as Record<string, string>).groq).includes('•••') && !String((masked as Record<string, string>).groq).includes('FAKE'))

  console.log('\n=== ۴) فراخوانی کامل aiComplete (موتور اصلی + پشتیبان خودکار) ===')
  try {
    const out = await aiComplete(
      [
        { role: 'system', content: 'فقط با حداکثر ۵ کلمه جواب بده.' },
        { role: 'user', content: 'Hola — سلام کن' },
      ],
      { maxTokens: 40 }
    )
    check('فراخوانی کامل جواب داد', Boolean(out && out.trim()), (out || '').slice(0, 60))
    console.log(`  خروجی: ${out.slice(0, 60)}`)
  } catch (e) {
    check('فراخوانی کامل جواب داد', false, e instanceof Error ? e.message.slice(0, 140) : '')
  }

  console.log(`\nنتیجه: ${pass} ✓ / ${fail} ✗\n`)
  process.exit(fail > 0 ? 1 : 0)
}

void main()
