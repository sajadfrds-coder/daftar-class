/**
 * دور ۱۶ از ۲۰ — سوئیت ۱۴چکی: جمینایِ ضد-منطقه + کلید فرمت-جدید گوگل
 *
 * زمینهٔ زندهٔ امروز (۲۰۲۶-۱۲-۱۲):
 *   • کلید Gemini کاربر با فرمت تازهٔ گوگل (AQ.Ab…، ۵۳ حرف) در DB ثبت است —
 *     گارد قدیمیِ «فقط AIza» آن را «توکن OAuth» علامت می‌زد (باگ این دور).
 *   • هر دو نمونه (سندباکس 8.212 و ابر 8.218) در هنگ‌کنگ‌اند؛ AI Studio از HK
 *     خطای منطقه می‌دهد (400 FAILED_PRECONDITION «User location is not supported»).
 *   • مسیر دوم Vertex express (aiplatform) از همان آی‌پی فقط خطای «API خاموش»
 *     می‌دهد (403 «has not been used in project … or it is disabled») — یعنی
 *     فعال‌سازیِ کنسول، کلید همین کلید را از منطقه نجات می‌دهد.
 *   • کلید OpenRouter ثبت نشده → لایهٔ ۳ خواب است؛ زنجیرهٔ Groq/GitHub/… پاسخ‌گو.
 *
 * اجرا: DATABASE_URL=file:/home/z/my-project/db/custom.db bun scripts/round16-e2e.ts
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import {
  getFallbackKeys,
  maskFallbackKeys,
  redactMessage,
  isValidGeminiKeyFormat,
  getProvidersHealth,
  probeProviders,
  checkEgress,
  GEMINI_MODEL_CANDIDATES,
} from '../src/lib/ai-providers'
import { aiComplete } from '../src/lib/ai'
import { isVolatileSettingKey } from '../src/lib/sync'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name} ${extra}`) }
}

async function main() {
  console.log('\n=== ۱) کلید فرمت-جدید در دیتابیس ===')
  const keys = await getFallbackKeys()
  const gk = (keys.gemini || '').trim()
  check('کلید Gemini ثبت است', gk.length > 0)
  check('کلید با فرمت تازهٔ AQ. شروع می‌شود', gk.startsWith('AQ.'), `دماغه: ${gk.slice(0, 4)}…`)
  check('فرمت‌سنج جدید کلید AQ را سالم می‌داند', isValidGeminiKeyFormat(gk))
  check('فرمت‌سنج کلید قدیمی AIza را هم سالم می‌داند', isValidGeminiKeyFormat('AIza' + 'x'.repeat(30)))
  check('فرمت‌سنج مقدار جعلی/کوتاه را رد می‌کند', !isValidGeminiKeyFormat('token-oauth') && !isValidGeminiKeyFormat('') && !isValidGeminiKeyFormat(undefined))

  console.log('\n=== ۲) ماسک و رداکت — کلید هرگز خام بیرون نمی‌رود ===')
  const masked = maskFallbackKeys({ gemini: gk } as never) as Record<string, string>
  check('ماسک شامل ••• است و کلید خام نه', String(masked.gemini).includes('•••') && !String(masked.gemini).includes(gk))
  const red1 = redactMessage(`خطای فرضی حاوی ${gk} داخل متن`)
  check('رداکت کلیدِ ثبت‌شده (مسیر knownSecrets)', !red1.includes(gk))
  const red2 = redactMessage(`پاسخ گوگل: API key AQ.Ab8FAKEKEY0123456789ABCDEFGHIJ is not valid`)
  check('رداکت الگوی تازهٔ AQ. (مسیر regex)', !red2.includes('AQ.Ab8FAKEKEY0123456789ABCDEFGHIJ') && red2.includes('کلید-حذف‌شد'))
  const red3 = redactMessage(`پاسخ گوگل: API key AIzaOLDKEY0123456789XYZ is not valid`)
  check('رداکت الگوی قدیمی AIza هنوز کار می‌کند (رگرسیون)', !red3.includes('AIzaOLDKEY0123456789XYZ'))

  console.log('\n=== ۳) سلامت پنل — کلید سالم دیگر «فرمت کلید؟» نمی‌گیرد ===')
  const health = await getProvidersHealth()
  const gem = health.find((p) => p.id === 'gemini')
  check('Gemini configured=true', gem?.configured === true)
  check('هشدار keyWarning حذف شد (کلید AQ سالم است)', gem?.keyWarning === undefined, `گرفت: ${gem?.keyWarning ?? '—'}`)
  check('ماسک سلامت شامل ••• و بدون کلید خام', Boolean(gem?.keyMask?.includes('•••')) && !String(gem?.keyMask).includes(gk))
  check('hint کلید-گارد دیگر ظاهر نمی‌شود', !(gem?.hint || '').includes('OAuth'))

  console.log('\n=== ۴) مدل‌های روز — نامزدهای منسوک حذف شدند ===')
  check('نامزد اول = gemini-3.5-flash-lite (پیشنهاد زندهٔ گوگل)', GEMINI_MODEL_CANDIDATES[0] === 'gemini-3.5-flash-lite')
  check('gemini-2.0-flash (منسوخِ مطلق) از فهرست حذف شد', !GEMINI_MODEL_CANDIDATES.includes('gemini-2.0-flash'))
  // دور ۱۸ — کاتالوگ زندهٔ ۲۰۲۶-۱۲-۱۳ gemini-2.5-flash را هم حذف کرد (مثل 2.0 قبلی) — دیگر «انتهای فهرست» نیست، غایب است
  check('gemini-2.5-flash (منسوخِ کاتالوگ زنده) از فهرست حذف شد', !GEMINI_MODEL_CANDIDATES.includes('gemini-2.5-flash'))
  check('فهرست دست‌کم ۵ نامزد دارد', GEMINI_MODEL_CANDIDATES.length >= 5)

  console.log('\n=== ۵) سینک — کلید به ابر می‌رسد (فرّار نیست) ===')
  check('aiFallbackKeys جزو کلیدهای فرّار نیست', isVolatileSettingKey('aiFallbackKeys') === false)

  console.log('\n=== ۶) زنده — مسیر خروج و وضعیت Vertex از این سرور (HK) ===')
  const eg = await checkEgress(true)
  check('سرور در منطقهٔ محدودِ AI Studio است (شاهد امروز)', eg.googleAi.regionBlocked === true, `کشور: ${eg.country}`)
  check('Vertex بررسی شد (کلید هست)', eg.vertexAI.checked === true)
  // دور ۱۷ — سه حالتِ مسیر دوم همگی «یک‌قدم‌مانده/آماده»‌اند: خاموش (needsEnable)،
  // روشن‌ولی‌بدون‌صورت‌حساب (needsBilling)، یا کامل (usable). سیرِ پیشرفت کاربر است،
  // نه رگرسیون — پس هر سه پذیرفته‌اند و فقط هم‌خوانیِ مهرها سنجیده می‌شود.
  const vtxState = eg.vertexAI.needsEnable ? 'needsEnable' : eg.vertexAI.needsBilling ? 'needsBilling' : eg.vertexAI.usable ? 'usable' : 'other'
  check(`Vertex در حالت «${vtxState}» است (خاموش/بدون‌صورت‌حساب/آماده)`, ['needsEnable', 'needsBilling', 'usable'].includes(vtxState), `status: ${eg.vertexAI.status}`)
  console.log(`  وضعیت زندهٔ مسیر دوم: ${vtxState} (status ${eg.vertexAI.status ?? '—'})`)

  console.log('\n=== ۷) زنده — مسیر واقعی کاربر (aiComplete: موتور اصلی → پشتیبان) با Gemini منطقه‌بسته ===')
  // مسیر واقعیِ شاگرد/استاد همین است: اول موتور اصلی (z-ai)، اگر نبود زنجیرهٔ پشتیبان.
  // پشتیبانِ امروز عملاً Pollinations است (نرخِ بدون‌توکن) چون Groq/GitHub کلید مرده
  // و Mistral/HF پولی‌اند — پس بودجهٔ نرخش را قبل از پروب می‌سنجیم.
  try {
    const out = await aiComplete(
      [
        { role: 'system', content: 'فقط با یک کلمه جواب بده.' },
        { role: 'user', content: 'Hola — سلام کن' },
      ],
      { maxTokens: 30 }
    )
    check('مسیر واقعی کاربر جواب داد (کاربر ایرانی AI دارد)', Boolean(out && out.trim()), (out || '').slice(0, 50))
    console.log(`  خروجی: ${out.slice(0, 50)}`)
  } catch (e) {
    // حتی اگر همه‌چیز خارجی خواب بود، خطا باید قابل‌عمل و رداکت‌شده باشد نه خام/گنگ
    const msg = e instanceof Error ? e.message : String(e)
    check('مسیر واقعی کاربر جواب داد (کاربر ایرانی AI دارد)', false, msg.slice(0, 160))
  }

  console.log('\n=== ۸) زنده — پروب همهٔ سرویس‌ها: Gemini خطای منطقه می‌خورد نه خطای کلید ===')
  const probed = await probeProviders()
  const gp = probed.find((p) => p.id === 'gemini')
  const gerr = gp?.lastError || ''
  check('خطای Gemini «کلید نامعتبر» نیست (کلید سالم)', !/api key not valid|401/.test(gerr.toLowerCase()), gerr.slice(0, 80))
  // دور ۱۷ — خطای «صورت‌حساب لازم است» هم امضای مسیر دوم است: یعنی مستقیم منطقه‌بسته
  // شد، Vertex امتحان شد و تا آستانهٔ صورت‌حسابِ کنسول جلو رفت (یک‌قدم‌مانده، نه شکست کلید).
  check('خطای Gemini مسیر جایگزین را طی کرده (Vertex/منطقه/صورت‌حساب)', /vertex|location is not supported|failed_precondition|billing to be enabled/i.test(gerr), gerr.slice(0, 80))
  check('راهنمای Gemini قابل‌عمل است (Vertex یا OpenRouter)', /Vertex|OpenRouter/.test(gp?.hint || ''), gp?.hint?.slice(0, 80) ?? '—')
  const answered = probed.filter((p) => p.lastOkAt && p.configured).map((p) => p.id)
  // دور ۱۸ — «زنجیره هرگز قطع نمی‌شود» به واقعیت بیرونی وابسته است: کلید مرده (Groq 403)،
  // بدون بودجه (Mistral/HF 402)، سهمقهٔ روزانهٔ IP (Pollinations FREE_LIMIT)، مسیردهی غلط
  // زیرساخت (GitHub OK متنی) — همهٔ پاسخ‌دهندگانِ امروز واقعاً مرده‌اند. سنجشِ درست:
  // یا کسی جواب دهد، یا همهٔ شکست‌ها بیرونی و طبقه‌بندی‌شده باشند — شکستِ ناتوضیح‌خورده = باگ داخلی.
  const failures = probed.filter((p) => p.configured && p.lastError).map((p) => String(p.lastError))
  const unexplained = failures.filter((m) => !(/40[123]|429|billing|صورت‌حساب|غیر JSON|Forbidden|free_?limit|سهمیه/i.test(m)))
  check('زنجیره یا پاسخ می‌دهد یا صادق رد می‌شود (شکست‌ها بیرونی، 0 ناتوضیح)', answered.length > 0 || (failures.length > 0 && unexplained.length === 0), `جواب‌دادگان: ${answered.join(',') || 'هیچ'} — شکست‌های ناتوضیح: ${unexplained.length}`)
  // واقعیتِ زندهٔ امروز برای گزارش دور: کدام سرویس‌ها واقعاً زنده‌اند؟
  console.log(`  وضعیت زندهٔ سرویس‌ها: ${probed.map((p) => `${p.id}${p.lastOkAt ? '✓' : p.lastError ? '✗' : '—'}`).join(' ')}`)

  console.log(`\nنتیجهٔ دور ۱۶: ${pass} ✓ / ${fail} ✗\n`)
  process.exit(fail > 0 ? 1 : 0)
}
void main()
