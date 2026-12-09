/**
 * تست موتور راستی‌آزمایی داده‌محور نسخهٔ ۱۱ — بدون فراخوانی AI:
 *  • quoteInStudentText  — «غلط» باید عیناً از متن خود شاگرد باشد
 *  • verifyCitation      — استناد به جزوه/جلسهٔ واقعی
 *  • scanUnknownVocab / vocabCheckFails — واژه‌های خارج از کورپوس شاگرد
 *  • calibrateScore      — نمرهٔ داده‌محور
 *  • computeTenseStatus  — رگرسیون نسخهٔ ۱۰
 */
import { computeTenseStatus, quoteInStudentText, verifyCitation, scanUnknownVocab, vocabCheckFails, calibrateScore } from '../src/lib/ai'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name} ${extra}`) }
}

console.log('\n=== ۱) quoteInStudentText — غلط باید از متن خود شاگرد باشد ===')
{
  const text = 'Hola, me llamo Sara y soy de Irán. Tengo veinte años y me gusta la música.'
  check('نقل‌قول دقیق → پذیرفته', quoteInStudentText('me llamo Sara', text))
  check('نقل‌قول با نیم‌فاصله/تفاوت آکسان → پذیرفته', quoteInStudentText('me llamo sara y soy de iran', text))
  check('نقل‌قول کوتاه‌شده (۷۰٪ هم‌پوشانی) → پذیرفته', quoteInStudentText('me llamo Sara profesor', text))
  check('غلطِ ساخته‌شدهٔ AI (در متن نیست) → رد', !quoteInStudentText('ayer fui a la playa', text))
  check('جملهٔ کاملاً بی‌ربط → رد', !quoteInStudentText('el gato negro duerme', text))
  check('متن خالی → رد', !quoteInStudentText('', text))
}

console.log('\n=== ۲) verifyCitation — استناد باید به منبع واقعی باشد ===')
{
  const targets = ['جزوهٔ حاضر ser/estar', 'مکالمه رستوران', 'اعداد ۱ تا ۵۰', 'Handout: Presente simple']
  check('نام دقیق جزوه → تأیید', verifyCitation('طبق جزوهٔ حاضر ser/estar', targets) != null)
  check('بخشی از نام جزوه → تأیید', verifyCitation('جزوهٔ حاضر', targets) != null)
  check('موضوع جلسه → تأیید', verifyCitation('مثل جلسهٔ مکالمه رستوران', targets) != null)
  check('جزوهٔ جعلی → رد', verifyCitation('طبق جزوهٔ زمان گذشته', targets) == null)
  check('فهرست منابع خالی → رد (قابل تأیید نیست)', verifyCitation('طبق جزوهٔ X', []) == null)
  check('استناد بی‌محتوا → رد', verifyCitation('   ', targets) == null)
}

console.log('\n=== ۳) scanUnknownVocab — واژه‌های خارج از کورپوس شاگرد ===')
{
  const corpus = new Set(['hola', 'llamo', 'gusta', 'musica', 'espanol', 'profesora', 'escuela', 'libro', 'manana', 'trabajo', 'familia', 'madre', 'padre', 'casa', 'perro', 'gato', 'comida', 'agua', 'amigo', 'feliz', 'grande', 'pequeno', 'bueno', 'malo', 'dia', 'noche'])
  check('همه واژه‌ها از کورپوس → هیچ ناشناخته‌ای', scanUnknownVocab('hola me gusta musica y libro', corpus).length === 0)
  check('واژه‌های کارکردی (ser/tener/اعداد) → مجاز', scanUnknownVocab('soy tengo es uno dos tres muy bien', corpus).length === 0)
  check('واژهٔ ناشناخته پیدا می‌شود', scanUnknownVocab('ayer compré zapatos nuevos', corpus).includes('compre') && scanUnknownVocab('ayer compré zapatos nuevos', corpus).includes('zapatos'))
  check('متن فارسی → نادیده گرفته می‌شود', scanUnknownVocab('این یک جملهٔ فارسی است', corpus).length === 0)
  check('کورپوس خالی → چک غیرفعال', scanUnknownVocab('cualquier cosa rara xyz', new Set()).length === 0)
  check('آکسان مهم نیست (musica=música)', !scanUnknownVocab('me gusta la música', corpus).includes('musica'))
  check('vocabCheckFails آستانه: ۲ ناشناخته → پاس', !vocabCheckFails('compre zapatos musica', corpus, 2))
  check('vocabCheckFails آستانه: ۳ ناشناخته → رد', vocabCheckFails('compre zapatos maleta', corpus, 2))
}

console.log('\n=== ۴) calibrateScore — نمرهٔ داده‌محور ===')
{
  const c1 = calibrateScore(8, { corrections: 0, wordCount: 30, strictness: 'balanced' })
  check('متن بلند بدون غلط + نمرهٔ ۸ → کف ۱۲', c1.score === 12 && c1.adjusted.length === 1, JSON.stringify(c1))

  const c2 = calibrateScore(19, { corrections: 6, wordCount: 25, strictness: 'balanced' })
  check('۶ غلط + نمرهٔ ۱۹ → سقف ۱۷', c2.score === 17)

  const c3 = calibrateScore(9, { corrections: 0, wordCount: 40, strictness: 'strict' })
  check('حالت سخت‌گیر → کف اعمال نمی‌شود', c3.score === 9 && c3.adjusted.length === 0)

  const c4 = calibrateScore(16, { corrections: 2, wordCount: 30, strictness: 'balanced' })
  check('متن نرمال → دست‌نخورده', c4.score === 16 && c4.adjusted.length === 0)

  const c5 = calibrateScore(25, { corrections: 1, wordCount: 30, strictness: 'balanced' })
  check('نمرهٔ خارج از بازه → بریده به ۲۰', c5.score === 20)

  const c6 = calibrateScore(14, { corrections: 0, wordCount: 8, strictness: 'balanced' })
  check('متن خیلی کوتاه → کف اعمال نمی‌شود (داده کافی نیست)', c6.score === 14)
}

console.log('\n=== ۵) رگرسیون — تشخیص زمان از کورپوس (نسخهٔ ۱۰) ===')
{
  const st = computeTenseStatus('مرور جلسه گذشته و مکالمه رایج\nحاضر ser/estar/tener\nمعرفی خود')
  check('«جلسهٔ گذشته» → هیچ گذشته‌ای مجاز نمی‌شود', !st.past_indefinido && !st.past_perfecto && !st.past_imperfecto)
  const st2 = computeTenseStatus('زمان گذشته — پریتوریتو ایندیفینیدو\nصرف فعل‌های با قاعده')
  check('«پریتوریتو» → indefinido مجاز', st2.past_indefinido === true && st2.past_perfecto === false)
}

console.log(`\n————————————\nنتیجه: ${pass} ✓ | ${fail} ✗\n`)
process.exit(fail > 0 ? 1 : 0)
