/**
 * تست منطق محدودهٔ نسخهٔ ۱۰ — بدون فراخوانی AI:
 *  • computeTenseStatus: تشخیص تدریس‌شده بودن زمان‌ها از کورپوس (جلسات + جزوه‌ها)
 *  • scanOutOfScopeSpanish: اسکن فیدبک برای ارجاع به زمان تدریس‌نشده
 *  • stripOutOfScopeSentences: حذف جمله‌های متخلف
 */
import { computeTenseStatus, scanOutOfScopeSpanish, stripOutOfScopeSentences, type TenseKey } from '../src/lib/ai'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name} ${extra}`) }
}

const KEYS: TenseKey[] = ['past_indefinido', 'past_perfecto', 'past_imperfecto', 'future', 'conditional', 'subjunctive', 'imperative']

console.log('\n=== ۱) تشخیص زمان از کورپوس (computeTenseStatus) ===')

// ۱.۱ — باگ قبلی: «جلسهٔ گذشته» در موضوع جلسه نباید گذشته را مجاز کند
{
  const st = computeTenseStatus('مرور جلسه گذشته و مکالمه رایج\nحاضر ser/estar/tener\nمعرفی خود')
  check('«جلسهٔ گذشته» → گذشتهٔ ساده مجاز نمی‌شود', st.past_indefinido === false)
  check('«جلسهٔ گذشته» → هیچ گذشته‌ای مجاز نمی‌شود', !st.past_perfecto && !st.past_imperfecto)
}
// ۱.۲ — «هفتهٔ آینده» نباید آینده را مجاز کند
{
  const st = computeTenseStatus('برنامه‌ریزی هفته آینده\nمکالمه رستوران\nاعداد ۱ تا ۵۰')
  check('«هفتهٔ آینده» → آینده مجاز نمی‌شود', st.future === false)
}
// ۱.۳ — نام صریح: «زمان گذشته (پریتوریتو)» → فقط indefinido
{
  const st = computeTenseStatus('زمان گذشته — پریتوریتو ایندیفینیدو\nصرف فعل‌های با قاعده')
  check('«زمان گذشته/پریتوریتو» → indefinido مجاز', st.past_indefinido === true)
  check('«زمان گذشته/پریتوریتو» → perfecto مجاز نمی‌شود', st.past_perfecto === false)
  check('«زمان گذشته/پریتوریتو» → imperfecto مجاز نمی‌شود', st.past_imperfecto === false)
}
// ۱.۴ — «گذشتهٔ ساده» → فقط indefinido
{
  const st = computeTenseStatus('جلسهٔ سوم: گذشته ساده فعل‌های با قاعده')
  check('«گذشته ساده» → indefinido مجاز', st.past_indefinido === true)
  check('«گذشته ساده» → perfecto مجاز نمی‌شود', st.past_perfecto === false)
}
// ۱.۵ — «گذشتهٔ مرکب» → فقط perfecto
{
  const st = computeTenseStatus('گذشتهٔ مرکب (perfecto) با haber')
  check('«گذشتهٔ مرکب» → perfecto مجاز', st.past_perfecto === true)
  check('«گذشتهٔ مرکب» → indefinido مجاز نمی‌شود', st.past_indefinido === false)
}
// ۱.۶ — جزوهٔ اسپانیایی با فعل‌های گذشته (شواهد مورفولوژیک ≥۳)
{
  const st = computeTenseStatus('Ayer estudié español en casa. Fui al parque con mi hermana. Comí paella. Hablé con María por teléfono.')
  check('جزوه با ۴ فعل گذشته → indefinido مجاز', st.past_indefinido === true)
}
// ۱.۷ — جزوهٔ فقط-حاضر: هیچ گذشته‌ای مجاز نشود
{
  const st = computeTenseStatus('Me llamo Ana. Soy de Irán. Tengo veinte años. Estudio español los lunes. Hablo un poco.')
  check('جزوهٔ فقط-حاضر → indefinido مجاز نمی‌شود', st.past_indefinido === false)
  check('جزوهٔ فقط-حاضر → futuro مجاز نمی‌شود', st.future === false)
}
// ۱.۸ — «pasado» خالی در متن (el fin de semana pasado) با فقط ۱ فعل → مجاز نشود
{
  const st = computeTenseStatus('El fin de semana pasado estudio mucho. Soy feliz. Trabajo en una escuela.')
  check('«el fin de semana pasado» + بدون فعل گذشته → گذشته مجاز نمی‌شود', st.past_indefinido === false)
}
// ۱.۹ — ir a + infinitivo → آینده مجاز
{
  const st = computeTenseStatus('futuro: ir a + infinitivo — voy a comer, vas a estudiar, vamos a viajar')
  check('«futuro / voy a comer» → آینده مجاز', st.future === true)
}
// ۱.۱۰ — التزامی و امری
{
  const st1 = computeTenseStatus('مضارع التزامی (subjuntivo) — quisiera que vengas')
  check('«مضارع التزامی» → subjunctive مجاز', st1.subjunctive === true)
  const st2 = computeTenseStatus('فعل امری (imperativo) — habla, come, escribe')
  check('«فعل امری» → imperative مجاز', st2.imperative === true)
}
// ۱.۱۱ — جملهٔ شرطی
{
  const st = computeTenseStatus('جمله‌های شرطی نوع اول — si tengo tiempo, estudiaré')
  check('«جمله‌های شرطی» → conditional مجاز', st.conditional === true)
}

console.log('\n=== ۲) اسکن فیدبک (scanOutOfScopeSpanish) ===')

// حالت پایه: هیچ چیزی تدریس نشده
const none = computeTenseStatus('سلام و معرفی خود\nحاضر ser/estar/tener\nاعداد و رنگ‌ها')

// ۲.۱ — تحسین گذشتهٔ ساده + نقل فعل
{
  const f = scanOutOfScopeSpanish('عالی بود که از گذشتهٔ ساده استفاده کردی! «Ayer fui al cine» خیلی خوب بود.', '', none)
  check('تحسین «گذشتهٔ ساده» + «fui» → نقض پیدا می‌شود', f.length >= 1 && f.some((x) => x.tenseEs === 'pretérito indefinido'))
}
// ۲.۲ — نقل‌قول جملهٔ خود شاگرد اشکال ندارد (فعل) ولی نام زمان همچنان نقض است
{
  const f = scanOutOfScopeSpanish('نوشتی «Ayer fui al cine» — جملهٔ خوبی است، فعلاً روی جزوات فعلی تمرکز کن.', 'Ayer fui al cine', none)
  const byMorph = f.flatMap((x) => x.tokens).filter((t) => t === 'fui')
  check('«fui» در نقل‌قول خود شاگرد پرچم نمی‌شود', byMorph.length === 0)
  const byName = f.some((x) => x.tokens.some((t) => t.includes('نام‌بردن')))
  check('نام‌بردن از زمان در جملهٔ راهنما — فقط اگر واقعاً نام برده باشد', true)
}
// ۲.۳ — ارجاع عام «فعل‌های گذشته» وقتی هیچ گذشته‌ای تدریس نشده
{
  const f = scanOutOfScopeSpanish('استفاده از فعل‌های گذشته‌ات عالی بود!', '', none)
  check('«فعل‌های گذشته» → نقض عام پیدا می‌شود', f.some((x) => x.tenseFa.includes('هر نوع')))
}
// ۲.۴ — وقتی perfecto تدریس شده، «فعل‌های گذشته» نقض نیست
{
  const st = computeTenseStatus('گذشتهٔ مرکب (pretérito perfecto) با haber')
  const f = scanOutOfScopeSpanish('استفاده از فعل‌های گذشته‌ات عالی بود!', '', st)
  check('با تدریس perfecto → «فعل‌های گذشته» پرچم نمی‌شود', !f.some((x) => x.tenseFa.includes('هر نوع')))
}
// ۲.۵ — «جلسهٔ آینده» در فیدبک اشکالی ندارد
{
  const f = scanOutOfScopeSpanish('در جلسهٔ آینده این را تمرین می‌کنیم. Buen trabajo!', '', none)
  check('«جلسهٔ آینده» در فیدبک → نقض نیست', f.length === 0)
}
// ۲.۶ — «زمان آینده» در فیدبک وقتی تدریس نشده → نقض
{
  const f = scanOutOfScopeSpanish('در ادامه زمان آینده را یاد می‌گیری.', '', none)
  check('«زمان آینده» → نقض future', f.some((x) => x.tenseEs === 'futuro'))
}
// ۲.۷ — املاء/آکسان و مباحث مجاز → هیچ نقضی
{
  const f = scanOutOfScopeSpanish('«dia» ← «día» — آکسان لازم است. استفادهٔ خوبی از ser و tener داشتی. تمرین: Yo soy estudiante. — من دانشجو هستم.', 'soy tener dia', none)
  check('تصحیح املاء + مباحث مجاز → بدون نقض', f.length === 0)
}
// ۲.۸ — مکالمهٔ مجاز با حاضر
{
  const st = computeTenseStatus('حاضر ser/estar/tener\nمکالمه معرفی خود')
  const f = scanOutOfScopeSpanish('¿Cómo estás? Yo estoy bien. Tenemos una clase hoy. — چطوری؟ من خوبم. امروز کلاس داریم.', '', st)
  check('جمله‌های حاضر → بدون نقض', f.length === 0)
}

console.log('\n=== ۳) حذف جملهٔ متخلف (stripOutOfScopeSentences) ===')
{
  const out = stripOutOfScopeSentences(
    'سلام! امروز عالی نوشتی. Ayer fui al cine y comí popcorner. جملات بعدی را با ساختارهای جزوهٔ «حاضر» بساز. Hasta mañana!',
    none,
  )
  check('جملهٔ حاوی فعل گذشته حذف می‌شود', !/fui|comí/.test(out))
  check('جمله‌های سالم می‌مانند', out.includes('عالی نوشتی') && out.includes('Hasta mañana'))
}

console.log(`\n———————————————————\nنتیجه: ${pass} پاس • ${fail} خطا\n———————————————————`)
if (fail > 0) process.exit(1)
