/**
 * ai/scope — موتور محدوده: زمان‌های اسپانیایی، اسکن out-of-scope،
 * ساخت scope شاگرد و grounding روزانه. دور ۳۴ (مرحلهٔ ۲۹ ممیزی).
 */

import { db } from '@/lib/db'
import { formatJalali } from '@/lib/jalali'
import { normText, parseHandoutAnalysis, topicMatchesCorpus, type FeedbackStrictness, type HandoutAnalysis } from './generators'
import { aiJson } from './providers'
import { buildStudentNeeds } from './memory'


/**
 * دور ۳۴ (مرحلهٔ ۲۹ ممیزی) — قاعدهٔ محدوده: ثابت واحد.
 * قبلاً سه رشتهٔ تقریباً یکسان در ai.ts/chat/dossier کپی شده بودند و با هر
 * ویرایش، یکی از نسخه‌ها از بقیه جا می‌ماند. حالا همه از همین یکی می‌خوانند.
 */
export const SCOPE_RULE_STRICT =
  'قاعدهٔ محدوده: توضیح‌ها، مثال‌ها و تمرین‌ها فقط از ساختورها و واژه‌های همین پرونده. اگر بیرون فهرست پرسید، بگو این مبحث هنوز تدریس نشده و در جلسات بعدی می‌آید — خودت آموزشش نده. فقط اگر صریحاً معنی/ترجمهٔ «یک واژهٔ جدید» را پرسید، همان یک واژه را بگو — گرامر جدید نه.'
export const SCOPE_RULE_SHORT =
  'قاعدهٔ محدوده: مبحثی که در فهرست نیست یعنی تدریس نشده — آموزشش نده؛ بگو در جلسات بعدی آموزش داده می‌شود.'
export const SCOPE_RULE_STUDENT =
  'قاعدهٔ محدوده: در توضیح‌ها، مثال‌ها و تمرین‌ها فقط از ساختارها و واژه‌های همین فهرست استفاده کن. اگر چیزی خارج از فهرست پرسید، بگو این مبحث هنوز در کلاس تدریس نشده و بعداً آموزش داده می‌شود — خودت آموزشش نده. فقط اگر شاگرد صریحاً معنی/ترجمهٔ «یک واژهٔ جدید» را پرسید، همان یک واژه را می‌توانی بگویی — ولی گرامر جدید آموزش نده.'

export type TenseKey =
  | 'past_indefinido' | 'past_perfecto' | 'past_imperfecto'
  | 'future' | 'conditional' | 'subjunctive' | 'imperative'

interface TenseDef {
  key: TenseKey
  fa: string
  es: string
  /** نام‌بردن صریحِ مبحث در جلسه/جزوه → تدریس‌شده. سخت‌گیرانه: «جلسهٔ گذشته/آینده» (معنای زمانی، نه گرامری) تعیین نمی‌کند */
  name: RegExp
  /** ارجاع آموزشی در فیدبک — اگر تدریس‌نشده باشد، یافتن این الگو نقض است */
  ref: RegExp
  /** مورفولوژی اسپانیایی — برای اسکن فیدبک و شمارش شواهد در متن جزوه */
  morph?: RegExp
}

/**
 * مرزهای واژه به سبک یونیکد — برخلاف \b استاندارد، حروف دارای آکسان
 * (é, ó, í, á, ñ) را هم بخشی از واژه می‌داند؛ وگرنه «estudié» و «habló»
 * هرگز match نمی‌شوند.
 */
const umorph = (body: string): RegExp =>
  // بدنه در گروه می‌آید تا lookbehind/lookahead روی «همهٔ» بدیل‌ها اعمال شود، نه فقط اولی/آخری
  new RegExp('(?<![\\p{L}\\p{N}])(?:' + body + ')(?![\\p{L}\\p{N}])', 'giu')

/**
 * نسخهٔ ۱۰ — تشخیص زمان‌ها دو سیگنال مستقل دارد:
 *  ۱) name: نام‌بردنِ صریحِ گرامری (فارسی یا اسپانیایی). کلمات دوپهلو
 *     (گذشته/آینده/شرطیِ خالی) فقط وقتی می‌شمارند که در بافت گرامری بیایند —
 *     «جلسهٔ گذشته»، «هفتهٔ آینده» و «el año pasado» دیگر زمان را مجاز نمی‌کنند.
 *  ۲) morph (شمارش شواهد): اگر متن جزوه ۳+ فعلِ صرف‌شده از یک زمان را دارد،
 *     یعنی آن زمان واقعاً در جزوه آمده — حتی اگر اسمش برده نشده باشد.
 * ref برای اسکن فیدبک است: هر ارجاع آموزشی به زمانِ تدریس‌نشده نقض است.
 */
const TENSE_DEFS: TenseDef[] = [
  {
    key: 'past_perfecto', fa: 'گذشتهٔ مرکب (pretérito perfecto)', es: 'pretérito perfecto',
    name: /pret[eé]rito[\s\u200c]*perfecto|perfecto[\s\u200c]*compuesto|presente[\s\u200c]*perfecto|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:مرکب|ترکیبی)|حال[\s\u200c]*کامل|ماضی[\s\u200c]*(?:نزدیک|مرکب)/i,
    ref: /pret[eé]rito[\s\u200c]*perfecto|perfecto[\s\u200c]*compuesto|presente[\s\u200c]*perfecto|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:مرکب|ترکیبی)|حال[\s\u200c]*کامل|ماضی[\s\u200c]*(?:نزدیک|مرکب)/i,
    morph: umorph('(?:he|has|ha|hemos|hab[eé]is|han)\\s+(?:[\\p{L}\\p{N}]+(?:ado|ido)|hecho|visto|dicho|escrito|puesto|abierto|vuelto|muerto|roto|cubierto|resuelto|frito)'),
  },
  {
    key: 'past_indefinido', fa: 'گذشتهٔ ساده (pretérito indefinido)', es: 'pretérito indefinido',
    name: /indefinido|pret[eé]rito(?![\s\u200c]*(?:perfecto|imperfecto))|pasado[\s\u200c]*simple|زمان[\s\u200c]*گذشته|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:ساده|دور|بسیار[\s\u200c]*دور|اطلاعی)|ماضی(?![\s\u200c]*(?:نزدیک|مرکب|استمراری|ناقص))|پریتریتو|پریتوریتو|پرایتوریتو|پرایتریتو/i,
    ref: /indefinido|pret[eé]rito(?![\s\u200c]*(?:perfecto|imperfecto))|pasado[\s\u200c]*simple|زمان[\s\u200c]*گذشته|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:ساده|دور|بسیار[\s\u200c]*دور|اطلاعی)|ماضی(?![\s\u200c]*(?:نزدیک|مرکب|استمراری|ناقص))|پریتریتو|پریتوریتو|پرایتوریتو|پرایتریتو/i,
    morph: umorph('[\\p{L}\\p{N}]+(?:é|ó|í|aste|asteis|aron|ieron|ió|iste|imos|isteis)|(?:fui|fuiste|fue|fuimos|fueron|hice|hiciste|hizo|hicimos|hicieron|tuve|tuviste|tuvo|tuvimos|tuvieron|dije|dijiste|dijo|dijimos|dijeron|estuve|estuviste|estuvo|estuvimos|estuvieron|vine|viniste|vino|vinimos|vinieron|vio|dio|supe|supo|puse|puso|pude|pudo|quise|quiso|traje|trajo|anduve|anduvo|conduje|condujo|traduje|tradujo)'),
  },
  {
    key: 'past_imperfecto', fa: 'گذشتهٔ استمراری (pretérito imperfecto)', es: 'pretérito imperfecto',
    name: /imperfecto|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:استمراری|ناقص|ادامه[\s\u200c]*دار)|ماضی[\s\u200c]*(?:استمراری|ناقص)/i,
    ref: /imperfecto|گذشته[\s\u200c]*[ۀٔeی]?\s*(?:استمراری|ناقص|ادامه[\s\u200c]*دار)|ماضی[\s\u200c]*(?:استمراری|ناقص)/i,
    morph: umorph('[\\p{L}\\p{N}]+(?:aba|abas|ábamos|abais|aban)|(?:era|eras|éramos|eran|iba|ibas|íbamos|iban|ve[ií]a|ve[ií]as|ve[ií]amos|ve[ií]an|hac[ií]a|hac[ií]as|hac[ií]amos|hac[ií]an|dec[ií]a|dec[ií]as|dec[ií]amos|dec[ií]an|ten[ií]a|ten[ií]as|ten[ií]amos|ten[ií]an|estaba|estabas|estábamos|estaban|pod[ií]a|pod[ií]as|pod[ií]amos|pod[ií]an|quer[ií]a|quer[ií]as|quer[ií]amos|quer[ií]an|pon[ií]a|pon[ií]as|pon[ií]amos|pon[ií]an|ven[ií]a|ven[ií]as|ven[ií]amos|ven[ií]an|sab[ií]a|sab[ií]as|sab[ií]amos|sab[ií]an|daba|dabas|dábamos|daban)'),
  },
  {
    key: 'future', fa: 'زمان آینده (futuro)', es: 'futuro',
    name: /futuro|زمان[\s\u200c]*آینده|آینده[\s\u200c]*[ۀٔeی]?\s*(?:ساده|نزدیک)|ir[\s\u200c]*\+[\s\u200c]*a[\s\u200c]*\+|(?:فعل|صرف|گرامر|ساختار)[^\n]{0,8}آینده/i,
    ref: /futuro|زمان[\s\u200c]*آینده|آینده[\s\u200c]*[ۀٔeی]?\s*(?:ساده|نزدیک)|ir[\s\u200c]*a[\s\u200c]*\+|(?:فعل|زمان|صرف|گرامر|ساختار|تمرین|مبحث|قاعده|استفاده)[^\n]{0,12}آینده/i,
    morph: umorph('[\\p{L}\\p{N}]+(?:ré|rás|remos|réis|rán)|será|serán|tendrá|tendrán|hará|harán|irá|irán|vendrá|vendrán|podrá|podrán|querrá|dirá|dirán|sabrá|saldrá|pondrá|(?:voy|vas|va|vamos|vais|van)\\s+a\\s+[\\p{L}\\p{N}]+(?:ar|er|ir)'),
  },
  {
    key: 'conditional', fa: 'زمان شرطی (condicional)', es: 'condicional',
    name: /condicional|جمله[^\n]{0,8}شرطی|زمان[\s\u200c]*شرطی|فعل[\s\u200c]*شرطی/i,
    ref: /condicional|جمله[^\n]{0,8}شرطی|زمان[\s\u200c]*شرطی|فعل[\s\u200c]*شرطی|(?:گرامر|ساختار|تمرین|مبحث|قاعده|استفاده)[^\n]{0,12}شرطی/i,
    morph: umorph('[\\p{L}\\p{N}]+(?:ría|rías|ríamos|ríais|rían)|sería|serían|tendría|tendrían|haría|harían|iría|irían|vendría|vendrían|podría|podrían|querría|diría|dirían|sabría|saldría|pondría'),
  },
  {
    key: 'subjunctive', fa: 'التزامی/ساب‌خوانی (subjuntivo)', es: 'subjuntivo',
    name: /subjuntivo|subj[iu]nt|التزامی|ساب[\s\u200c]*خوان|مضارع[\s\u200c]*التزامی/i,
    ref: /subjuntivo|subj[iu]nt|التزامی|ساب[\s\u200c]*خوان|مضارع[\s\u200c]*التزامی/i,
  },
  {
    key: 'imperative', fa: 'فعل امری (imperativo)', es: 'imperativo',
    name: /imperativo|امری|صورت[\s\u200c]*امر|فعل[\s\u200c]*امر/i,
    ref: /imperativo|امری|صورت[\s\u200c]*امر|فعل[\s\u200c]*امر/i,
  },
]
/** واژه‌های اسپانیایی رایج که ظاهرِ مورفولوژی زمانی دارند ولی فعل نیستند */
const MORPH_STOPWORDS = new Set([
  'sí', 'aquí', 'así', 'allí', 'allá', 'más', 'quién', 'qué', 'cuál', 'cuándo', 'dónde', 'cómo', 'porqué',
  'además', 'jamás', 'atrás', 'quizá', 'quizás', 'café', 'después', 'según', 'está', 'estás', 'están',
  'estoy', 'sé', 'dé', 'té', 'bebé', 'francés', 'inglés', 'japonés', 'portugués', 'chino', 'holandés',
  'cordobés', 'cortés', 'montés', 'veintitrés', 'trece', 'quince', 'veinte', 'nueve', 'diecinueve',
  'mientras', 'también', 'quizás', 'luego', 'ya', 'ahora',
])

/** نتیجهٔ اسکنر قطعی — «در فیدبک به مبحث تدریس‌نشده اشاره شده» */
export interface ScopeFinding {
  tenseFa: string
  tenseEs: string
  /** واژه‌های مشکوک یا عبارت نام‌برده‌شده */
  tokens: string[]
}

/** ارجاع عام به «گذشته» بدون مشخص‌کردن نوعش — فقط وقتی نقض است که هیچ زمان گذشته‌ای تدریس نشده باشد */
const GENERIC_PAST_REF = /(?:فعل|صرف|گرامر|ساختار|تمرین|مبحث|قاعده|استفاده|کنترل|مسلط)[^\n]{0,14}گذشته/i

/**
 * اسکنر قطعی (کد، نه AI): هر ساختار زمانیِ تدریس‌نشده را در متنِ تولیدیِ AI می‌کَند.
 *  • ارجاع نامی (مثل «Pretérito indefinido» یا «زمان گذشته») → همیشه نقض، مگر اینکه ممنوع نباشد.
 *  • ارجاع عام به «گذشته» (مثل «فعل‌های گذشته») → نقض فقط اگر هیچ نوع گذشته‌ای تدریس نشده باشد.
 *  • مورفولوژی اسپانیایی (مثل «estudié»، «fui») → نقض اگر خود شاگرد آن واژه را ننوشته باشد
 *    (نقل‌قول جملهٔ خود شاگرد اشکالی ندارد؛ آموزش/تحسین/تصحیحِ آن اشکال دارد).
 * خروجی فقط «سرنخ» است؛ تصمیم نهایی با ممیزیِ AI است که با فهرست منابع چک می‌شود.
 */
export function scanOutOfScopeSpanish(
  feedback: string,
  studentText: string,
  tenseStatus: Record<TenseKey, boolean>,
): ScopeFinding[] {
  if (!feedback) return []
  const studentWords = new Set(
    normText(studentText).split(' ').filter(Boolean),
  )
  const findings: ScopeFinding[] = []
  for (const def of TENSE_DEFS) {
    if (tenseStatus[def.key]) continue // تدریس‌شده → مجاز
    const tokens = new Set<string>()
    // ۱) ارجاع نامی — مثلاً «گذشتهٔ ساده» یا «Pretérito indefinido»
    const nm = feedback.match(def.ref)
    if (nm) tokens.add(`نام‌بردن از «${nm[0]}»`)
    // ۲) مورفولوژی — واژه‌های اسپانیاییِ مشکوک که از خود شاگرد نیامده‌اند
    if (def.morph) {
      for (const m of feedback.matchAll(def.morph)) {
        const w = m[0].toLowerCase()
        if (w.length <= 2 || MORPH_STOPWORDS.has(w)) continue
        if (studentWords.has(normText(w))) continue // جملهٔ خود شاگرد است
        tokens.add(w)
      }
    }
    if (tokens.size) {
      findings.push({ tenseFa: def.fa, tenseEs: def.es, tokens: [...tokens].slice(0, 8) })
    }
  }
  // ۳) ارجاع عام به «گذشته» — فقط وقتی هیچ نوع گذشته‌ای تدریس نشده
  const anyPastTaught = tenseStatus.past_indefinido || tenseStatus.past_perfecto || tenseStatus.past_imperfecto
  if (!anyPastTaught) {
    const gm = feedback.match(GENERIC_PAST_REF)
    if (gm) {
      findings.push({ tenseFa: 'زمان گذشته (هر نوع)', tenseEs: 'pasado', tokens: [`نام‌بردن از «${gm[0]}»`] })
    }
  }
  return findings
}

/** شمارش فعل‌های صرف‌شدهٔ متمایز از یک زمان در متن — سیگنال «واقعاً در جزوه آمده» */
function countDistinctMorphForms(corpus: string, re: RegExp): number {
  if (!corpus || !re) return 0
  const words = new Set<string>()
  try {
    for (const m of corpus.matchAll(re)) {
      const w = m[0].toLowerCase()
      if (w.length > 2 && !MORPH_STOPWORDS.has(w)) words.add(w)
    }
  } catch { /* بی‌اهمیت */ }
  return words.size
}

/**
 * وضعیت هر ساختار زمانی برای یک کورپوس (جلسات + جزوه‌های شاگرد):
 * تدریس‌شده = نام‌بردن صریح مبحث «یا» ۳+ فعل صرف‌شدهٔ متمایز در متن جزوه.
 * خروجی برای تست هم export شده است.
 */
export function computeTenseStatus(corpus: string): Record<TenseKey, boolean> {
  const out = {} as Record<TenseKey, boolean>
  for (const def of TENSE_DEFS) {
    const named = def.name.test(corpus || '')
    const morphForms = def.morph ? countDistinctMorphForms(corpus || '', def.morph) : 0
    out[def.key] = named || morphForms >= 3
  }
  return out
}

/**
 * حذف جملات متخلف از متن (آخرین لایهٔ دفاعی گفتگو):
 * جمله‌هایی که مورفولوژی یا ارجاع نامیِ زمانِ تدریس‌نشده دارند حذف می‌شوند.
 */
export function stripOutOfScopeSentences(text: string, tenseStatus: Record<TenseKey, boolean>): string {
  if (!text) return ''
  const parts = text.split(/(?<=[.!?؟…\n])\s+/).filter((p) => p.trim())
  const kept = parts.filter((p) => scanOutOfScopeSpanish(p, '', tenseStatus).length === 0)
  return kept.join(' ').replace(/\s{2,}/g, ' ').trim()
}

/** آیا متنِ خودِ شاگرد ساختارِ تدریس‌نشده دارد؟ (نسخهٔ ۱۲ — تشخیص قطعی با کد، نه AI) */
export function studentTextHasOutOfScope(text: string, tenseStatus: Record<TenseKey, boolean>): boolean {
  try {
    return scanOutOfScopeSpanish(text, '', tenseStatus).length > 0
  } catch {
    return false
  }
}

/** یادداشت استاندارد «تدریس‌نشده» (نسخهٔ ۱۲) — وقتی مدل یادداشت ننوشته ولی کد تشخیص داده */
export const NOT_TAUGHT_STD =
  'بعضی جمله‌هایت از ساختارهایی استفاده می‌کنند که هنوز در کلاس‌های‌مان تدریس نشده‌اند — فعلاً روی جزوه‌ها و تمرین‌های همین مرحله تمرکز کن؛ به‌زودی به آن‌ها هم می‌رسیم.'

// ————————————————————————————————————————————————
//  موتور راستی‌آزمایی داده‌محور (نسخهٔ ۱۱)
//  هر ادعای AI باید از داده‌های واقعیِ ثبت‌شده بیاید؛ کد (نه AI) تأییدش می‌کند:
//   ۱) quoteInStudentText — «غلط» باید عیناً از متن خود شاگرد آمده باشد
//   ۲) verifyCitation — استناد «طبق جزوهٔ X» باید به جزوه/جلسهٔ واقعی اشاره کند
//   ۳) buildStudentVocabCorpus + scanUnknownVocab + vocabCheckFails — واژه‌های
//      اسپانیایی AI باید از جزوه‌ها/واژگان/متن‌های خودِ شاگرد بیایند
//   ۴) calibrateScore — نمره با داده‌های واقعی (طول متن، تعداد غلط) کالیبره می‌شود
// ————————————————————————————————————————————————

/** استخراج واژه‌های لاتین (فقط اسپانیایی — متن فارسی حساب نمی‌شود) */
export function latinWords(s: string): string[] {
  return (String(s || '').match(/[a-zA-ZáàâäéèêëíìîïóòôöúùûüñçÁÉÍÓÚÑÜ']+/g) || [])
    .map((w) => normText(w))
    .filter((w) => w.length >= 2)
}

/**
 * واژه‌های کارکردی/پایهٔ اسپانیایی — همیشه مجازند چون ساختار زبان‌اند، نه «محتوای تدریس‌شده»:
 * حروف تعریف، ضمیر، حرف اضافه، حرف ربط، واژه‌های پرسشی، فعل‌های هسته‌ای حاضر
 * (ser/estar/tener/hacer/ir/poder/querer)، اعداد ۰-۱۰۰ و سلام/خداحافظی.
 * هیچ واژهٔ محتوایی (اسم/صفت/فعل خاص) اینجا نیست — آن‌ها باید در کورپوس شاگرد باشند.
 */
const ES_ALLOW = new Set((
  'el la los las un una unos unas al del ' +
  'yo tu usted ustedes el ella ello ellos ellas me te se lo la le les nos os ' +
  'mio mia mios mias tuyo tuya suyo suya quien quienes alguien nadie algo nada ' +
  'todo todos toda todas cada mismo misma otros otras otro otra mucho mucha muchos muchas poco pocos ' +
  'de en con por para sin sobre entre desde hasta hacia tras ' +
  'y ou pero sino porque pues como cuando mientras aunque que cual donde si no ni ' +
  'nunca siempre tambien tampoco ahora luego ya muy mas menos bastante casi solo aqui alli bien mal asi ' +
  'que cual quien cuando donde como cuanto cuanto quien ' +
  'soy eres es somos sois son ser sea ' +
  'estoy estas esta estamos estais estan estar ' +
  'tengo tienes tiene tenemos tienen tener ' +
  'hago haces hace hacemos hacen hacer ' +
  'voy vas va vamos vais van ir ' +
  'puedo puedes puede podemos pueden poder ' +
  'quiero quieres quiere queremos quieren querer ' +
  'hay gusta gustan gustar ' +
  'digo dices dice decimos dicen decir ' +
  'veo ves ve vemos ven ver ' +
  'hola adios gracias favor perdon disculpa hasta luego buenas buenos dia dias tarde noche ' +
  'cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince ' +
  'dieciseis diecisiete dieciocho diecinueve veinte treinta cuarenta cincuenta sesenta setenta ochenta noventa cien'
).split(/\s+/).map((w) => normText(w)).filter(Boolean))

/** واژه‌های اسپانیاییِ خارج از کورپوس واقعی شاگرد (جزوه‌ها/واژگان/متن‌های خودش) */
export function scanUnknownVocab(esText: string, corpus: Set<string>): string[] {
  if (!esText || corpus.size === 0) return []
  const unknown = new Set<string>()
  for (const w of latinWords(esText)) {
    if (w.length < 3) continue
    if (ES_ALLOW.has(w) || corpus.has(w)) continue
    unknown.add(w)
  }
  return [...unknown].slice(0, 12)
}

/** آیا متن اسپانیایی از واژه‌های واقعیِ این شاگرد خارج رفته است؟ maxUnknown = سقف واژهٔ ناشناخته */
export function vocabCheckFails(esText: string, corpus: Set<string>, maxUnknown = 2): boolean {
  return scanUnknownVocab(esText, corpus).length > maxUnknown
}

/** «غلط» ادعاشده باید عیناً از متن خود شاگرد آمده باشد — غلطِ ساخته‌شدهٔ AI حذف می‌شود */
export function quoteInStudentText(quote: string, text: string): boolean {
  const q = normText(quote)
  const t = normText(text)
  if (!q || !t) return false
  if (t.includes(q)) return true
  const qw = q.split(' ').filter((w) => w.length >= 2)
  if (!qw.length) return false
  const tw = new Set(t.split(' '))
  const hit = qw.filter((w) => tw.has(w)).length
  return hit / qw.length >= 0.7
}

/** استناد به منبع باید به یکی از منابع واقعی (عنوان جزوه/موضوع جلسه) اشاره کند */
export function verifyCitation(source: string, targets: string[]): string | null {
  const s = normText(source)
  if (!s) return null
  if (!targets.length) return null // بدون منبع واقعی، استناد قابل تأیید نیست
  for (const raw of targets) {
    const t = normText(raw)
    if (!t) continue
    if (s.includes(t) || t.includes(s)) return source.trim()
    const tw = t.split(' ').filter((w) => w.length >= 3)
    if (!tw.length) continue
    const sw = s.split(' ')
    const hit = tw.filter((w) => sw.includes(w)).length
    if (tw.length <= 2 ? hit === tw.length : hit / tw.length >= 0.6) return source.trim()
  }
  return null
}

/** کورپوس واژگان واقعی این شاگرد — جزوه‌هایش + فلش‌کارت‌ها + متن‌های قبلی + تکالیف + جلسات */
export async function buildStudentVocabCorpus(scope: StudentScope, studentId: string): Promise<Set<string>> {
  const parts: string[] = []
  for (const h of scope.handouts) {
    parts.push(h.content || '')
    for (const v of h.analysis?.keyVocab || []) parts.push(v.es || '')
  }
  for (const t of scope.openTasks) for (const i of t.items) parts.push(i.text || '')
  for (const x of scope.sessions) parts.push(x.topics || '')
  const [cards, texts] = await Promise.all([
    db.vocabCard.findMany({ where: { studentId }, select: { front: true }, take: 300 }),
    db.dailyText.findMany({ where: { studentId }, orderBy: { at: 'desc' }, take: 12, select: { content: true } }),
  ])
  parts.push(...cards.map((c) => c.front), ...texts.map((t) => t.content))
  const corpus = new Set<string>()
  for (const p of parts) for (const w of latinWords(p)) if (w.length >= 3) corpus.add(w)
  return corpus
}

/** نمرهٔ داده‌محور: کف/سقف‌های منطقی بر اساس داده‌های واقعی متن */
export function calibrateScore(
  score: number,
  opts: { corrections: number; wordCount: number; strictness: FeedbackStrictness; prevScores?: number[] },
): { score: number; adjusted: string[] } {
  let s = Math.max(0, Math.min(20, Math.round(Number(score) || 0)))
  const adjusted: string[] = []
  if (opts.corrections === 0 && opts.wordCount >= 20 && opts.strictness !== 'strict' && s < 12) {
    s = 12
    adjusted.push('متن بلند بدون هیچ غلطِ تدریس‌شده — کف نمرهٔ ۱۲ اعمال شد')
  }
  if (opts.corrections >= 5 && s >= 19) {
    s = 17
    adjusted.push('۵+ غلطِ ثبت‌شده با نمرهٔ ۱۹+ نمی‌خواند — سقف ۱۷ اعمال شد')
  }
  return { score: s, adjusted }
}

// ————————— محدودهٔ واقعی شاگرد —————————

/** جزوه‌ای که در محدودهٔ این شاگرد است */
export interface ScopedHandout {
  id: string
  title: string
  level: string | null
  tags: string | null
  content: string
  analysis: HandoutAnalysis | null
  /** assigned = استاد تخصیص داده | inferred = از موضوعات جلسات استنباط شده */
  match: 'assigned' | 'inferred'
  createdAt: Date
}

export interface StudentScope {
  student: { id: string; name: string; level: string; goal: string | null; learningStyle: string | null; tags: string | null; teacherId: string | null }
  sessions: { date: Date; topics: string; durationMin: number }[]
  /** فقط جزوه‌های تدریس‌شده به همین شاگرد */
  handouts: ScopedHandout[]
  openTasks: { title: string; items: { text: string; done: boolean }[] }[]
  lastTexts: { at: Date; content: string; aiScore: number | null }[]
  /** فهرست سفید — تنها مباحث مجاز */
  allowedTopics: string[]
  /** وضعیت هر ساختار زمانی: true = در جلسات/جزوه‌های این شاگرد آمده (مجاز) */
  tenseStatus: Record<TenseKey, boolean>
  forbiddenTenses: { fa: string; es: string }[]
  allowedTenseNames: { fa: string; es: string }[]
  /** هیچ جلسه و جزوه‌ای ثبت نشده — فیدبک باید فوق‌محافظه‌کار باشد */
  scopeEmpty: boolean
}

/**
 * محدودهٔ واقعی یک شاگرد (نسخهٔ ۹) — منبع واحد همهٔ فرایندهای AI:
 *  • جلسات خود شاگرد (تا ۶۰ جلسه)
 *  • جزوه‌هایی که استاد به او تخصیص داده یا موضوعاتشان با جلساتش هم‌پوشانی دارد
 *    (جزوهٔ «همهٔ استاد» دیگر به‌عنوان تدریس‌شده به همه حساب نمی‌شود!)
 *  • تکالیف باز + متن‌های روزانهٔ قبلی
 *  • فهرست سفید موضوعات + وضعیت ساختارهای زمانی + فهرست سیاه تدریس‌نشده‌ها
 */
export async function buildStudentScope(studentId: string, teacherId?: string | null): Promise<StudentScope | null> {
  const s = await db.student.findUnique({
    where: { id: studentId },
    select: { id: true, name: true, level: true, goal: true, learningStyle: true, tags: true, teacherId: true },
  })
  if (!s) return null
  if (teacherId && s.teacherId && s.teacherId !== teacherId) return null

  const [sessions, allHandouts, assignments, openTasks, lastTexts] = await Promise.all([
    db.session.findMany({
      where: { studentId, status: { in: ['held', 'makeup'] } },
      orderBy: { date: 'desc' }, take: 60,
      select: { date: true, topics: true, durationMin: true },
    }),
    db.handout.findMany({
      where: s.teacherId ? { OR: [{ teacherId: null }, { teacherId: s.teacherId }] } : undefined,
      orderBy: { createdAt: 'desc' }, take: 40,
      select: { id: true, title: true, level: true, tags: true, content: true, analysis: true, createdAt: true },
    }),
    db.handoutAssignment.findMany({
      where: { studentId },
      select: { handoutId: true, status: true, createdAt: true },
    }),
    db.task.findMany({
      where: { studentId, status: 'pending' },
      orderBy: { createdAt: 'desc' }, take: 3,
      include: { items: { orderBy: { order: 'asc' }, take: 5, select: { text: true, done: true } } },
    }),
    db.dailyText.findMany({
      where: { studentId, status: 'feedbacked' },
      orderBy: { at: 'desc' }, take: 5,
      select: { at: true, content: true, aiScore: true },
    }),
  ])

  // ——— کورپوس جلسات (برای استنتاج جزوه‌های هم‌پوشان) ———
  const sessionsCorpus = sessions.map((x) => x.topics || '').map(normText).filter(Boolean).join(' ')

  // ——— جزوه‌های در محدودهٔ این شاگرد ———
  const assignByHandout = new Map(assignments.map((a) => [a.handoutId, a]))
  const handouts: ScopedHandout[] = []
  for (const h of allHandouts) {
    const a = assignByHandout.get(h.id)
    if (a?.status === 'active') {
      handouts.push({
        id: h.id, title: h.title, level: h.level, tags: h.tags, content: h.content,
        analysis: parseHandoutAnalysis(h.analysis), match: 'assigned', createdAt: a.createdAt,
      })
      continue
    }
    if (a?.status === 'blocked') continue // استاد صریحاً این جزوه را برای این شاگرد خارج کرده
    if (!sessionsCorpus) continue // بدون جلسه‌ی ثبت‌شده، استنباط معنا ندارد
    const analysis = parseHandoutAnalysis(h.analysis)
    const probeTexts = [h.title, h.tags, ...(analysis?.topics ?? []), ...(analysis?.grammarPoints ?? []).slice(0, 6)]
    if (probeTexts.some((t) => t && topicMatchesCorpus(t, sessionsCorpus))) {
      handouts.push({
        id: h.id, title: h.title, level: h.level, tags: h.tags, content: h.content,
        analysis, match: 'inferred', createdAt: h.createdAt,
      })
    }
  }

  // ——— فهرست سفید موضوعات ———
  const allowedTopics: string[] = []
  for (const x of sessions) {
    if (x.topics?.trim()) allowedTopics.push(x.topics.trim())
  }
  for (const h of handouts) {
    const topics = h.analysis?.topics?.length
      ? h.analysis.topics
      : (h.tags || '').split(/[,،؛]\s*/).map((t) => t.trim()).filter(Boolean).slice(0, 5)
    for (const t of topics) {
      if (t.trim()) allowedTopics.push(`${t.trim()} (جزوهٔ «${h.title}»)`)
    }
  }

  // ——— وضعیت ساختارهای زمانی: مجاز فقط با نام صریح مبحث یا ۳+ شاهد مورفولوژیک در جزوه‌های همین شاگرد ———
  const corpusRaw = [
    ...sessions.map((x) => x.topics || ''),
    ...handouts.flatMap((h) => [
      h.title || '', h.tags || '', h.content,
      ...(h.analysis?.topics ?? []), ...(h.analysis?.grammarPoints ?? []), ...(h.analysis?.tenses ?? []),
    ]),
  ].join('\n')
  const tenseStatus = computeTenseStatus(corpusRaw)
  const forbiddenTenses = TENSE_DEFS.filter((d) => !tenseStatus[d.key]).map((d) => ({ fa: d.fa, es: d.es }))
  const allowedTenseNames = TENSE_DEFS.filter((d) => tenseStatus[d.key]).map((d) => ({ fa: d.fa, es: d.es }))

  return {
    student: {
      id: s.id, name: s.name, level: s.level || 'A2', goal: s.goal,
      learningStyle: s.learningStyle, tags: s.tags, teacherId: s.teacherId,
    },
    sessions,
    handouts,
    openTasks: openTasks.map((t) => ({ title: t.title, items: t.items.map((i) => ({ text: i.text, done: i.done })) })),
    lastTexts,
    allowedTopics: [...new Set(allowedTopics)],
    tenseStatus,
    forbiddenTenses,
    allowedTenseNames,
    scopeEmpty: sessions.length === 0 && handouts.length === 0,
  }
}

/**
 * زمینهٔ کامل فیدبک متن روزانه — نسخهٔ ۹ (محدودهٔ دقیق هر شاگرد)
 *
 * سه لایه:
 *  ۱) فهرست سفید: جلسات + جزوه‌های تخصیص‌یافته/استنباط‌شدهٔ همین شاگرد (+ متن کامل جزوه‌ها)
 *  ۲) فهرست سیاه صریح: ساختارهای زمانی تدریس‌نشده با نام فارسی + اسپانیایی
 *  ۳) حالت ویژهٔ شاگرد بدون سوابق — فوق‌محافظه‌کار
 */
export interface DailyGrounding {
  text: string
  scopeDigest: string
  handoutTitles: string[]
  handoutCount: number
  sessionCount: number
  /** نسخهٔ ۹ */
  tenseStatus: Record<TenseKey, boolean>
  forbiddenTenses: { fa: string; es: string }[]
  allowedTopics: string[]
  scopeEmpty: boolean
  /** ——— نسخهٔ ۱۱ — داده‌های خام برای راستی‌آزمایی کد ——— */
  /** موضوعات واقعی جلسات (برای تأیید استنادها) */
  sessionTopics: string[]
  /** موضوعات تحلیل‌شدهٔ جزوه‌ها (برای تأیید استنادها) */
  handoutTopics: string[]
  /** نمره‌های متن‌های قبلی — برای کالیبراسیون روند */
  prevScores: number[]
  /** کورپوس واژگان واقعی شاگرد (نرمال‌شده) — برای اسکن واژهٔ خارج از دامنه */
  vocabCorpus: string[]
}

export async function buildDailyGroundingFull(studentId: string, teacherId?: string | null): Promise<DailyGrounding | null> {
  const scope = await buildStudentScope(studentId, teacherId)
  if (!scope) return null
  const { student, sessions, handouts, openTasks, lastTexts, forbiddenTenses, scopeEmpty } = scope

  const FULL_COUNT = 3
  const PER_HANDOUT_CHARS = 3200
  // اول جزوه‌های تخصیص‌یافتهٔ استاد (تازه‌ترین)، بعد استنباط‌شده‌ها
  const ordered = [...handouts].sort((a, b) =>
    a.match === b.match ? b.createdAt.getTime() - a.createdAt.getTime() : a.match === 'assigned' ? -1 : 1,
  )
  const fullOnes = ordered.slice(0, FULL_COUNT)

  const handoutIndexLines = ordered.map((h) => {
    const topics = h.analysis?.topics?.length
      ? h.analysis.topics
      : (h.tags || '').split(/[,،؛]\s*/).map((t) => t.trim()).filter(Boolean).slice(0, 5)
    return `• «${h.title}»${h.level ? ` (سطح ${h.level})` : ''}${topics.length ? ` — موضوعات: ${topics.slice(0, 5).join('، ')}` : ''}${h.match === 'inferred' ? ' [استنباط از جلسات]' : ' [تخصیص استاد]'}`
  })

  const fullHandoutBlocks = fullOnes.map((h) => {
    const vocab = (h.analysis?.keyVocab || []).slice(0, 8).map((v) => `${v.es} (${v.fa})`).join('، ')
    return [
      `—— جزوهٔ «${h.title}»${h.level ? ` — سطح ${h.level}` : ''}${h.tags ? ` [${h.tags}]` : ''} ——`,
      h.content.slice(0, PER_HANDOUT_CHARS),
      h.analysis?.summary ? `(خلاصهٔ تحلیل AI: ${h.analysis.summary})` : '',
      vocab ? `(واژگان کلیدی جزوه: ${vocab})` : '',
    ].filter(Boolean).join('\n')
  })

  const shownSessions = sessions.slice(0, 30)
  const sessionLines = shownSessions.map((x) => `${formatJalali(x.date)}: «${x.topics}»`)
  if (sessions.length > shownSessions.length) sessionLines.push(`(و ${sessions.length - shownSessions.length} جلسهٔ قدیمی‌تر)`)

  const taskLines = openTasks.map((t) => `• تکلیف باز «${t.title}»${t.items.length ? ` — آیتم‌ها: ${t.items.map((i) => `${i.text}${i.done ? ' ✓' : ''}`).join(' | ')}` : ''}`)

  const trendLines = lastTexts.map((x, i) => {
    const snippet = x.content.replace(/\s+/g, ' ').slice(0, 140)
    return `${i + 1}) ${formatJalali(x.at)} — نمرهٔ ${x.aiScore ?? '؟'}/۲۰ — گزیدهٔ متن: «${snippet}…»`
  })

  const forbiddenBlock = forbiddenTenses.length
    ? forbiddenTenses.map((t) => `• ${t.fa} / ${t.es}`).join('\n')
    : '• (ساختار مشخصی در فهرست سیاه نیست — اما هر ساختار خارج از فهرست سفید بالا را تدریس‌نشده فرض کن)'

  // نیازهای واقعی شاگرد (نسخهٔ ۱۰) — الگوی خطا/تکلیف باز/مرور واژه/تمرین هفته
  let needsBlock = ''
  try {
    const needs = await buildStudentNeeds(studentId)
    if (needs?.block) needsBlock = needs.block
  } catch { /* نیازها نباید فیدبک را بشکنند */ }

  // کورپوس واژگان واقعی شاگرد (نسخهٔ ۱۱) — برای راستی‌آزمایی کد
  let vocabCorpus: string[] = []
  try { vocabCorpus = [...(await buildStudentVocabCorpus(scope, studentId))] } catch { /* بی‌اهمیت */ }

  const text = [
    '[پروفایل شاگرد]',
    `نام: ${student.name} | سطح: ${student.level}${student.goal ? ` | هدف: ${student.goal}` : ''}${student.learningStyle ? ` | سبک یادگیری: ${student.learningStyle}` : ''}${student.tags ? ` | برچسب‌ها: ${student.tags}` : ''}`,
    needsBlock,
    '',
    '[فهرست کامل چیزهایی که تا امروز به همین شاگرد آموزش داده شده — تنها منبع مجاز برای قضاوت]',
    '— جلسات (جدید → قدیم) —',
    sessionLines.length ? sessionLines.join('\n') : 'جلسه‌ای ثبت نشده',
    '— جزوه‌های تدریس‌شده به همین شاگرد —',
    handoutIndexLines.length
      ? handoutIndexLines.join('\n')
      : 'جزوه‌ای در محدودهٔ این شاگرد نیست (جزوه‌هایی که استاد به او تخصیص نداده یا موضوعشان در جلساتش نیامده، تدریس‌نشده محسوب می‌شوند)',
    '',
    '[متن کامل جزوه‌های همین شاگرد]',
    fullHandoutBlocks.length ? fullHandoutBlocks.join('\n\n') : '—',
    taskLines.length ? `[تکالیف باز او]\n${taskLines.join('\n')}` : '',
    `[روند متن‌های روزانهٔ قبلی${trendLines.length ? ' (جدید → قدیم)' : ''}]`,
    trendLines.length ? trendLines.join('\n') : 'این اولین متن روزانهٔ این شاگرد است.',
    '',
    '[فهرست سیاه — این‌ها هنوز به همین شاگرد تدریس نشده؛ نام بردن، تصحیح، آموزش، تحسین یا تمرین‌سازی برایشان به هیچ شکلی ممنوع]',
    forbiddenBlock,
    scopeEmpty
      ? '\n[وضعیت ویژه] هیچ جلسه یا جزوه‌ای برای این شاگرد ثبت نشده. تنها مجاز: تشویق + تصحیح املاء/آکسان (مثل dia→día، espanol→español، que→qué در جملهٔ پرسشی) + ساده‌ترین ساختارهای جلسهٔ اول (سلام و خداحافظی، معرفی اسم ¿Cómo te llamas? / Me llamo…، حاضرِ ser/estar/tener، اعداد و رنگ‌ها). هر گرامر دیگری — هر نوع گذشته، آینده، التزامی، ضمیر مفعول، جمع بستن — را آموزش/تصحیح/تحسین نکن، حتی اگر خودش در متن استفاده کرده باشد.'
      : '',
  ].filter(Boolean).join('\n')

  const scopeDigest = [
    `جلسات تدریس‌شده به همین شاگرد: ${shownSessions.map((x) => `«${x.topics}»`).join('؛ ') || '—'}`,
    `جزوه‌های تدریس‌شده به همین شاگرد: ${ordered.map((h) => `«${h.title}»${h.analysis?.topics?.length ? ` (${h.analysis.topics.slice(0, 4).join('، ')})` : ''}`).join('؛ ') || '—'}`,
    `تکالیف باز: ${openTasks.map((t) => `«${t.title}»`).join('؛ ') || '—'}`,
    `مباحث ممنوع (تدریس‌نشده — ارجاع/تصحیح/تحسین/تمرین ممنوع): ${forbiddenTenses.length ? forbiddenTenses.map((t) => t.fa).join('، ') : 'هر چیزی خارج از فهرست بالا'}`,
  ].join('\n')

  return {
    text,
    scopeDigest,
    handoutTitles: ordered.map((h) => h.title),
    handoutCount: handouts.length,
    sessionCount: sessions.length,
    tenseStatus: scope.tenseStatus,
    forbiddenTenses,
    allowedTopics: scope.allowedTopics,
    scopeEmpty,
    // ——— نسخهٔ ۱۱ ———
    sessionTopics: sessions.map((x) => x.topics || '').filter(Boolean),
    handoutTopics: handouts.flatMap((h) => (h.analysis?.topics ?? []).slice(0, 6)),
    prevScores: lastTexts.map((x) => x.aiScore).filter((v): v is number => v != null).slice(0, 6),
    vocabCorpus,
  }
}

/** سازگاری با نسخهٔ قبل — فقط متن زمینه */
export async function buildDailyGrounding(studentId: string, teacherId?: string | null): Promise<string> {
  const full = await buildDailyGroundingFull(studentId, teacherId)
  return full?.text ?? ''
}

/** وضعیت تخصیص جزوه‌ها به شاگردها — برای UI استاد (نسخهٔ ۹) */
export interface HandoutReach {
  students: { id: string; name: string; level: string | null }[]
  byHandout: Record<string, { assigned: string[]; blocked: string[]; inferred: string[] }>
}

export async function computeHandoutReach(teacherId?: string | null): Promise<HandoutReach> {
  const [students, handouts, assignments, sessions] = await Promise.all([
    db.student.findMany({
      where: { archived: false },
      select: { id: true, name: true, level: true },
    }),
    db.handout.findMany({
      where: teacherId ? { OR: [{ teacherId: null }, { teacherId }] } : undefined,
      orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, title: true, tags: true, analysis: true },
    }),
    db.handoutAssignment.findMany({ select: { handoutId: true, studentId: true, status: true } }),
    db.session.findMany({
      where: { status: { in: ['held', 'makeup'] } },
      select: { studentId: true, topics: true },
      take: 2000,
    }),
  ])

  const corpusByStudent = new Map<string, string>()
  for (const s of sessions) {
    const cur = corpusByStudent.get(s.studentId) || ''
    corpusByStudent.set(s.studentId, `${cur} ${normText(s.topics || '')}`.trim())
  }

  const byHandout: HandoutReach['byHandout'] = {}
  for (const h of handouts) {
    const entry = { assigned: [] as string[], blocked: [] as string[], inferred: [] as string[] }
    for (const a of assignments) {
      if (a.handoutId !== h.id) continue
      if (a.status === 'blocked') entry.blocked.push(a.studentId)
      else if (a.status === 'active') entry.assigned.push(a.studentId)
    }
    const assignedSet = new Set(entry.assigned)
    const blockedSet = new Set(entry.blocked)
    const analysis = parseHandoutAnalysis(h.analysis)
    for (const s of students) {
      if (assignedSet.has(s.id) || blockedSet.has(s.id)) continue
      const corpus = corpusByStudent.get(s.id)
      if (!corpus) continue
      const probeTexts = [h.title, h.tags, ...(analysis?.topics ?? []), ...(analysis?.grammarPoints ?? []).slice(0, 6)]
      if (probeTexts.some((t) => t && topicMatchesCorpus(t, corpus))) entry.inferred.push(s.id)
    }
    byHandout[h.id] = entry
  }

  return { students, byHandout }
}



interface DailyAudit {
  ok: boolean
  violations: { quote: string; issue: string }[]
  revised: string
  score?: number
}

/** چکیدهٔ فشردهٔ محدودهٔ شاگرد — برای ممیزی مستقل (فیدبک روزانه/نوشتار/مکالمه) */
export function scopeDigestOf(scope: StudentScope): string {
  return [
    `جلسات تدریس‌شده به همین شاگرد: ${scope.sessions.map((x) => `«${x.topics}»`).join('؛ ') || '—'}`,
    `جزوه‌های تدریس‌شده به همین شاگرد: ${scope.handouts.map((h) => `«${h.title}»${h.analysis?.topics?.length ? ` (${h.analysis.topics.slice(0, 4).join('، ')})` : ''}`).join('؛ ') || '—'}`,
    `مباحث ممنوع (تدریس‌نشده — ارجاع/تصحیح/تحسین/تمرین ممنوع): ${scope.forbiddenTenses.length ? scope.forbiddenTenses.map((t) => t.fa).join('، ') : 'هر چیزی خارج از فهرست بالا'}`,
  ].join('\n')
}

/**
 * ممیزی مستقل فیدبک (نسخهٔ ۹، عمومی‌شده در نسخهٔ ۱۰) — فراخوانی دوم AI:
 *  • سرنخ‌های قطعیِ اسکنر کد (واژه‌های مورفولوژیک + نام‌بردن از زمان‌های تدریس‌نشده) به ممیز داده می‌شود.
 *  • هر ارجاع آموزشی به مبحثِ تدریس‌نشده (بیرون از جلسات/جزوه‌های همین شاگرد) حذف می‌شود.
 *  • هرگز جریان اصلی را نمی‌شکند: خطا → همان فیدبک اصلی برمی‌گردد.
 */
export async function auditDailyFeedback(
  feedback: string,
  scopeDigest: string,
  findings: ScopeFinding[],
  opts: { teacherId?: string | null; studentId?: string | null; subject?: string } = {}
): Promise<{ revised: string | null; score: number | null; violations: number }> {
  if (!feedback) return { revised: null, score: null, violations: 0 }
  try {
    const hints = findings.length
      ? `\n🚩 سرنخ‌های قطعیِ اسکنر (این موارد را حتماً بررسی کن؛ اگر مربوط به مبحث تدریس‌نشده‌اند — و نقلِ مستقیم جملهٔ خود شاگرد نیستند — از revised حذفشان کن):\n${findings.map((f) => `- ${f.tenseFa}: ${f.tokens.join('، ')}`).join('\n')}\n`
      : ''
    const r = await aiJson<DailyAudit>({
      kind: 'daily_text_audit',
      teacherId: opts.teacherId ?? null,
      studentId: opts.studentId ?? null,
      system: 'تو ممیازِ آموزشی هستی. تنها کارت: یافتن ارجاع‌های آموزشیِ خارج از محدودهٔ تدریس‌شده در فیدبک یک معلم. دقیق و بی‌تعارف باش؛ سبک و لحن را دست نمی‌زنی.',
      schemaHint: '{"ok":false,"violations":[{"quote":"عبارت دقیق از فیدبک","issue":"چرا خارج از محدوده است"}],"revised":"کل فیدبکِ اصلاح‌شده — همان ساختار و لحن، فقط بدون ارجاع‌های خارج از محدوده","score":16}',
      prompt: `فهرست منابع مجاز — تنها چیزهایی که واقعاً به همین شاگرد آموزش داده شده (جلسات خودش + جزوه‌های تخصیص‌یافته به او + تکالیف):
${scopeDigest || '—'}
${hints}
فیدبکِ تولیدشده برای ${opts.subject || 'متن روزانهٔ'} این شاگرد:
"""${feedback.slice(0, 6000)}"""

این‌ها نقض محدوده‌اند:
• آموزش، تصحیح، توضیح یا تحسینِ قاعده/زمان فعل/ساختار گرامری/واژه‌ای که در منابع مجاز نیست (مثلاً تصحیح یا تحسین زمانِ گذشته وقتی گذشته هنوز تدریس نشده)
• پیشنهاد تمرین دربارهٔ مبحث خارج از منابع
• ارجاع آموزشی («یاد گرفتی که…»، «طبق قاعدهٔ …») به چیزی که در منابع نیست

این‌ها نقض نیستند:
• نقل‌قول مستقیم جمله‌های خودِ شاگرد (در جدول غلط‌ها یا متن شاگرد) — به شرطی که ساختارِ تدریس‌نشده در آن تصحیح، توضیح یا تحسین نشده باشد
• اشارهٔ کوتاه به اینکه ساختری هنوز تدریس نشده و بعداً آموزش داده می‌شود (بدون آموزشِ آن و بدون نام‌بردن از جزئیاتش)
• اصلاح/توضیح‌هایی که به جلسه یا جزوهٔ فهرست‌شده استناد می‌کنند
• تصحیح املاء/آکسان (dia→día) — املاء همیشه مجاز است
• توصیه‌های عمومی انگیزشی بدون محتوای گرامری/واژگانی جدید

اگر ok=false: در revised کل فیدبک را بازنویسی کن — همان ساختار شماره‌دار، همان لحن گرم؛ ارجاع‌های خارج از محدوده حذف یا با ارجاع معتبر به جزوه/جلسه جایگزین شوند. ردیف‌های جدول غلط‌ها که به ساختار تدریس‌نشده مربوط‌اند را کامل حذف کن — نه فقط توضیحشان را تغییر بده؛ «نسخهٔ درستِ» یک ساختار تدریس‌نشده هم نقض است. اگر نقض‌ها روی نمره اثر گذاشته‌اند score را اصلاح کن؛ وگرنه همان نمرهٔ فعلی را در score بنویس. اگر نقضی نیست ok=true.`,
      temperature: 0.2,
      maxTokens: 2600,
    })
    if (!r.data || r.data.ok === true) return { revised: null, score: null, violations: 0 }
    const revised = String(r.data.revised || '').trim()
    const violations = Array.isArray(r.data.violations) ? r.data.violations.length : 0
    const s = Number(r.data.score)
    const score = Number.isFinite(s) ? Math.max(0, Math.min(20, Math.round(s))) : null
    return revised.length >= 80 ? { revised, score, violations } : { revised: null, score, violations }
  } catch {
    return { revised: null, score: null, violations: 0 }
  }
}

// ————————— فیدبک ساخت‌یافتهٔ متن روزانه (نسخهٔ ۹) —————————

export interface DailyFeedbackJson {
  score?: number
  greeting?: string
  corrections?: { wrong?: string; right?: string; why?: string; type?: string; source?: string }[]
  strengths?: string[]
  upgradeTips?: string[]
  handoutLink?: string
  homeworkLink?: string
  nextPractice?: string[]
  /** نسخهٔ بازنویسی‌شدهٔ متن شاگرد فقط با ساختارهای تدریس‌شده (نسخهٔ ۱۱) */
  rewrite?: string
  notTaughtNote?: string
  teacherNote?: string
  closing?: string
}

export const STRICTNESS_CALIBRATION: Record<FeedbackStrictness, string> = {
  lenient: 'نمره‌دهی دلگرم‌کننده: اگر متنِ مرتبطی از آموخته‌ها نوشته ۱۶-۱۹ بده؛ ایرادها را کوتاه و مهربان بگو و روی پیشرفت تمرکز کن.',
  balanced: 'نمره‌دهی منصفانه: متن خوبِ کم‌غلط از آموخته‌ها ۱۷-۱۹؛ خطاهای مکرر ۱۴-۱۶؛ متن پرخطا یا خیلی کوتاه زیر ۱۳.',
  strict: 'نمره‌دهی دقیق و حساب‌شده: هر خطای واقعی از آموخته‌ها را در جدول بیاور و روی نمره اثر بده؛ ۱۹-۲۰ فقط برای متن تقریباً بی‌نقص از آموخته‌ها.',
}

/** حذف تگ‌های HTML از فیلدهای متنی مدل — خروجی AI گاهی تگ قطره‌چکانی دارد (نسخهٔ ۱۰) */
export function stripHtml(s: unknown): string {
  return String(s ?? '').replace(/<[^>]*>/g, '')
}

/** مونتاژ قطعی فیدبک نهایی از اجزای JSON — ساختار یکسان برای همهٔ متن‌ها */
export function assembleDailyFeedback(d: DailyFeedbackJson, rawOutput: string): { score: number; feedback: string } {
  const score = Math.max(0, Math.min(20, Math.round(Number(d.score) || 0)))
  const sections: string[] = []
  const faNums = ['۱', '۲', '۳', '۴', '۵', '۶', '۷']
  let sec = 0
  const nextNum = (): string => faNums[sec++] ?? String(sec)

  if (d.greeting?.trim()) sections.push(stripHtml(d.greeting).trim().slice(0, 400))

  const corrections = (Array.isArray(d.corrections) ? d.corrections : [])
    .filter((c) => c && c.wrong && c.right)
    .slice(0, 6)
  if (corrections.length) {
    sections.push([
      `${nextNum()}) غلط‌ها:`,
      ...corrections.map((c) =>
        `• «${stripHtml(c.wrong).slice(0, 120)}» ← «${stripHtml(c.right).slice(0, 120)}» — ${stripHtml(c.why).slice(0, 200)}${c.type ? ` (${stripHtml(c.type).slice(0, 20)})` : ''}${c.source ? ` | منبع: ${stripHtml(c.source).slice(0, 120)}` : ''}`,
      ),
    ].join('\n'))
  }

  const strengths = (Array.isArray(d.strengths) ? d.strengths : []).filter(Boolean).slice(0, 3)
  if (strengths.length) sections.push(`${nextNum()}) نقاط قوت متن:\n${strengths.map((s) => `• ${stripHtml(s).slice(0, 200)}`).join('\n')}`)

  const upgrades = (Array.isArray(d.upgradeTips) ? d.upgradeTips : []).filter(Boolean).slice(0, 2)
  if (upgrades.length) sections.push(`${nextNum()}) برای ارتقا (فقط از آموخته‌هایت):\n${upgrades.map((s) => `• ${stripHtml(s).slice(0, 220)}`).join('\n')}`)

  if (d.handoutLink?.trim()) sections.push(`${nextNum()}) پیوند با جزوه‌ها/جلسات: ${stripHtml(d.handoutLink).trim().slice(0, 350)}`)
  if (d.homeworkLink?.trim()) sections.push(`${nextNum()}) تکلیف: ${stripHtml(d.homeworkLink).trim().slice(0, 250)}`)

  const practice = (Array.isArray(d.nextPractice) ? d.nextPractice : []).filter(Boolean).slice(0, 3)
  if (practice.length) sections.push(`${nextNum()}) تمرین فردا (فقط از آموخته‌ها):\n${practice.map((s) => `• ${stripHtml(s).slice(0, 200)}`).join('\n')}`)

  if (d.rewrite?.trim()) sections.push(`${nextNum()}) نسخهٔ بازنویسی‌شدهٔ متن (فقط با ساختارهای تدریس‌شده):\n${stripHtml(d.rewrite).trim().slice(0, 2500)}`)

  if (d.notTaughtNote?.trim()) sections.push(`📌 ${stripHtml(d.notTaughtNote).trim().slice(0, 220)}`)
  if (d.closing?.trim()) sections.push(stripHtml(d.closing).trim().slice(0, 250))

  let feedback = sections.join('\n\n').trim()
  if (!corrections.length && !strengths.length && !practice.length) {
    // خروجی ساخت‌یافته خالی بود → از خروجی خام مدل استفاده کن
    feedback = feedback || rawOutput.trim().slice(0, 4000)
  }
  return { score, feedback }
}

