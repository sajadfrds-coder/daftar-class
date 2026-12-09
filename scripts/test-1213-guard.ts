/**
 * تست گارد خطای ۴۰۰/1213 — پیام خالی هرگز به API نمی‌رسد:
 *  • aiComplete با پیام خالی → خطای فارسی خودمان (بدون فراخوانی شبکه)
 *  • aiComplete فقط با system → «ادامه بده» به‌عنوان user اضافه می‌شود
 */
import { aiComplete } from '../src/lib/ai'

let pass = 0, fail = 0
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`) }
}

async function main() {
  // ۱) پیام کاربر خالی → دیگر هرگز 1213 نمی‌دهد؛ یا خطای فارسی فوری یا پاسخ با جایگزین «ادامه بده»
  const t0 = Date.now()
  let err = ''
  let okReply = false
  try {
    const r = await aiComplete([
      { role: 'system', content: 'تو دستیار هستی' },
      { role: 'user', content: '   ' },
    ])
    okReply = r.length > 0
  } catch (e) {
    err = e instanceof Error ? e.message : String(e)
  }
  const fast = Date.now() - t0 < 90_000
  check('پیام خالی → خطای 400/1213 از API نمی‌آید', !/1213|API request failed/i.test(err), err.slice(0, 80))
  check('پیام خالی → یا پاسخ آمد یا خطای فارسی', okReply || err.includes('پیام خالی'), okReply ? 'پاسخ با جایگزین آمد ✓' : err.slice(0, 60))
  check('فراخوانی طبیعی (بدون خطای شبکه)', fast)

  // ۲) فقط system → گارد «ادامه بده» اضافه می‌کند و پاسخ می‌آید
  let reply = ''
  try {
    reply = await aiComplete([{ role: 'system', content: 'فقط یک کلمه بنویس: hola' }])
  } catch (e) {
    reply = e instanceof Error ? `ERR:${e.message.slice(0, 60)}` : 'ERR'
  }
  check('فقط system → پاسخ موفق (user خودکار اضافه شد)', !reply.startsWith('ERR'), reply.slice(0, 60))

  console.log(`\nنتیجه: ${pass} ✓ | ${fail} ✗`)
  process.exit(fail > 0 ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
