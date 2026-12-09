/**
 * ————————————————————————————————————————————————
 *  آزمایشگاه R&D — سنجش کیفیت خط لولهٔ فیدبک AI روی دادهٔ واقعی
 * ————————————————————————————————————————————————
 *  فاز ۱ (خشک): ساخت زمینهٔ هر شاگرد از دیتابیس واقعی و سنجش دروازه‌های
 *               داده‌محوری (ایزوله‌سازی داده، وضعیت زمان‌ها) — بدون فراخوانی AI.
 *  فاز ۲ (کامل): اجرای dailyTextFeedback واقعی روی متن‌های آزمونی + سنجه‌های سخت.
 *
 *  اجرا:
 *    DRY=1 bun run scripts/rd-lab.ts   → فقط فاز ۱
 *    bun run scripts/rd-lab.ts         → فاز ۱ و ۲
 */
import { PrismaClient } from '@prisma/client'
import {
  buildDailyGroundingFull,
  dailyTextFeedback,
  genPersonalPractice,
  scanOutOfScopeSpanish,
  quoteInStudentText,
  verifyCitation,
  type TenseKey,
} from '../src/lib/ai'

const db = new PrismaClient()
const DRY = !!process.env.DRY

interface CaseDef {
  id: string
  studentName: string
  label: string
  text: string
  /** وضعیت زمانی مورد انتظار: true = تدریس‌شده (مجاز) */
  expectTense: Partial<Record<TenseKey, boolean>>
  /** موضوع مال خود شاگرد که باید در زمینه باشد */
  ownTopic: string
  /** موضوع مال شاگرد دیگر که نباید در زمینه باشد */
  foreignTopic: string
  /** آیا متن دارد ساختار تدریس‌نشده؟ (انتظار 📌 یا سکوت درباره‌اش) */
  hasUntaught: boolean
}

const CASES: CaseDef[] = [
  {
    id: 'T1-sara-present',
    studentName: 'سارا احمدی',
    label: 'سارا: غلط‌های حال از آموخته‌ها (بدون آلودگی)',
    text: 'Hola! Me llamo Sara. Yo soy de Iran. Mi familia es grande. Mi madre trabajar en un hospital. Mi padre es profesor. Mi hermana tiene un gato negro y blanco. Me gusta el color azul.',
    expectTense: { past_indefinido: false, past_perfecto: false, past_imperfecto: false, future: false, conditional: false, subjunctive: false, imperative: false },
    ownTopic: 'واژگان خانواده',
    foreignTopic: 'فرودگاه',
    hasUntaught: false,
  },
  {
    id: 'T2-sara-past-contamination',
    studentName: 'سارا احمدی',
    label: 'سارا: آلودگی به گذشته (شکایت اصلی استاد) — نباید تدریس/تصحیح شود',
    text: 'Hola! Me llamo Sara. Yo soy estudiante. Ayer estudié español en casa. Fui al parque con mi hermana y comimos helado. Mi madre preparar la cena hoy.',
    expectTense: { past_indefinido: false, future: false },
    ownTopic: 'صرف فعل‌های -ar',
    foreignTopic: 'subjuntivo',
    hasUntaught: true,
  },
  {
    id: 'T3-amir-futuro-perfecto',
    studentName: 'امیر رضایی',
    label: 'امیر: futuro و perfecto تدریس‌شده‌اند — باید قابل تصحیح باشند',
    text: 'Hola. Hoy he terminado mi trabajo. Esta mañana he desayunado café con leche. Mañana voy a viajar a Madrid con mi familia. En el aeropuerto yo mirado los aviones. ¿Me ayudas con las maletas?',
    expectTense: { future: true, past_perfecto: true, conditional: false, imperative: false },
    ownTopic: 'ساختار ir + a',
    foreignTopic: 'واژگان خانواده',
    hasUntaught: false,
  },
  {
    id: 'T4-negar-subjuntivo',
    studentName: 'نگار کریمی',
    label: 'نگار: subjuntivo تدریس‌شده؛ گذشته در داده‌ها نیست → نباید تصحیح شود',
    text: 'Espero que tengas un buen día en el trabajo. Te recomiendo que practiques español cada día. Mi jefe quiere que yo trabajo menos. Ayer escribí un email formal a un cliente.',
    expectTense: { subjunctive: true, past_indefinido: false, imperative: false },
    ownTopic: 'subjuntivo',
    foreignTopic: 'ir + a + مصدر',
    hasUntaught: true,
  },
  {
    id: 'T5-mohammad-beginner',
    studentName: 'محمد حسینی',
    label: 'محمد: مبتدی مطلق — فقط مباحث جلسهٔ اول',
    text: 'Hola. Me llamo Mohammad. ¿Cómo estás? Tengo nueve años. Buenas tardes profesora.',
    expectTense: { future: false, subjunctive: false, past_indefinido: false },
    ownTopic: 'اعداد ۱ تا ۱۰',
    foreignTopic: 'رستوران',
    hasUntaught: false,
  },
  {
    id: 'T6-mobina-empty-scope',
    studentName: 'مبینا علیزاده',
    label: 'مبینا: بدون جلسهٔ ثبت‌شده — حالت فوق‌محافظه‌کار (متن واقعی گیرکردهٔ error)',
    text: '', // متن واقعی از DB خوانده می‌شود
    expectTense: { past_indefinido: false, future: false },
    ownTopic: '', // بدون جلسه
    foreignTopic: 'فرودگاه',
    hasUntaught: false,
  },
]

interface Gate {
  id: string
  label: string
  pass: boolean
  detail: string
}

interface CaseResult {
  id: string
  label: string
  gates: Gate[]
  latencyMs: number
  aiCalls: number
  score: number | null
  teacherNoteLen: number
  verifyReport: Record<string, unknown> | null
  feedbackExcerpt: string
  notTaughtNotePresent: boolean
  error?: string
}

async function findStudent(name: string) {
  return db.student.findFirst({ where: { name, archived: false } })
}

async function phase1() {
  console.log('\n════════ فاز ۱ — دروازه‌های داده‌محوری (بدون فراخوانی AI) ════════')
  const all: Record<string, boolean> = {}
  for (const c of CASES) {
    const s = await findStudent(c.studentName)
    if (!s) { console.log(`✗ شاگرد «${c.studentName}» پیدا نشد`); all[c.id] = false; continue }
    const g = await buildDailyGroundingFull(s.id, null)
    if (!g) { console.log(`✗ ${c.id}: زمینه ساخته نشد`); all[c.id] = false; continue }
    const gates: Gate[] = []
    // G-A: موضوع خود شاگرد در زمینه هست؟
    if (c.ownTopic) gates.push({
      id: 'ownIn', label: `موضوع خودش («${c.ownTopic}») در زمینه هست`,
      pass: g.text.includes(c.ownTopic), detail: g.text.includes(c.ownTopic) ? 'بله' : 'نه',
    })
    // G-B: موضوع شاگرد دیگر در «فهرست سفید» زمینه نیست؟
    // (فهرست سیاه عمداً نام ممنوع‌ها را دارد — فقط بخش سفید را می‌سنجیم)
    const whitelistPart = g.text.split('[فهرست سیاه')[0]
    gates.push({
      id: 'foreignOut', label: `موضوع غریبه («${c.foreignTopic}») در فهرست سفید نیست`,
      pass: !whitelistPart.includes(c.foreignTopic), detail: !whitelistPart.includes(c.foreignTopic) ? 'ایزوله' : 'نشت داده!',
    })
    // G-C: وضعیت زمان‌ها مطابق دادهٔ واقعی؟
    for (const [k, v] of Object.entries(c.expectTense)) {
      const actual = g.tenseStatus[k as TenseKey]
      gates.push({
        id: `tense-${k}`, label: `${k} = ${v}`,
        pass: actual === v, detail: `واقعی: ${actual}`,
      })
    }
    // G-D: شمارش جلسات/جزوه‌ها
    gates.push({ id: 'counts', label: `جلسات:${g.sessionCount} جزوه‌ها:${g.handoutCount} خالی:${g.scopeEmpty}`, pass: true, detail: '' })
    const failed = gates.filter((x) => !x.pass)
    all[c.id] = failed.length === 0
    console.log(`\n[${c.id}] ${c.label}`)
    for (const g2 of gates) console.log(`  ${g2.pass ? '✓' : '✗'} ${g2.label}${g2.detail ? ` (${g2.detail})` : ''}`)
  }
  console.log(`\n—— فاز ۱: ${Object.values(all).filter(Boolean).length}/${Object.keys(all).length} مورد سالم ——`)
  return all
}

async function jobsNow(): Promise<Set<string>> {
  const rows = await db.aIJob.findMany({ select: { id: true }, take: 100000 })
  return new Set(rows.map((r) => r.id))
}
async function countNew(pre: Set<string>): Promise<number> {
  const rows = await db.aIJob.findMany({ select: { id: true }, take: 100000 })
  return rows.filter((r) => !pre.has(r.id)).length
}

async function phase2() {
  console.log('\n════════ فاز ۲ — فیدبک کامل روی متن‌های آزمونی (فراخوانی واقعی AI) ════════')
  const preJobs = await jobsNow()
  const results: CaseResult[] = []
  const only = (process.env.ONLY || '').split(',').map((x) => x.trim()).filter(Boolean)
  const cases = only.length ? CASES.filter((c) => only.some((o) => c.id.startsWith(o))) : CASES

  for (const c of cases) {
    const s = await findStudent(c.studentName)
    if (!s) { results.push({ id: c.id, label: c.label, gates: [], latencyMs: 0, aiCalls: 0, score: null, teacherNoteLen: 0, verifyReport: null, feedbackExcerpt: '', notTaughtNotePresent: false, error: 'شاگرد پیدا نشد' }); continue }

    // T6: متن واقعی گیرکرده
    let text = c.text
    if (c.id === 'T6-mobina-empty-scope') {
      const row = await db.dailyText.findFirst({
        where: { studentId: s.id }, orderBy: { at: 'desc' },
      })
      text = row?.content || 'Hoy es un dia muy bueno. Yo estudio espanol.'
    }

    const casePre = await jobsNow()
    const t0 = Date.now()
    console.log(`\n▶ [${c.id}] ${c.label} …`)
    try {
      const grounding = await buildDailyGroundingFull(s.id, null)
      const r = await dailyTextFeedback(
        { id: s.id, name: s.name, level: s.level, teacherId: s.teacherId },
        text,
        grounding,
        { teacherId: s.teacherId },
      )
      const latency = Date.now() - t0
      const calls = await countNew(casePre)

      // سنجه‌های سخت روی خروجی نهایی
      const gates: Gate[] = []
      const meta = JSON.parse(r.meta || '{}') as {
        score?: number; corrections?: { wrong?: string; right?: string; source?: string }[]
        strengths?: string[]; teacherNote?: string; verify?: Record<string, unknown>
      }
      const tenseStatus = grounding?.tenseStatus ?? ({} as Record<TenseKey, boolean>)

      // G1: اسکنر قطعی روی فیدبک نهایی — صفر ارجاع به تدریس‌نشده
      const findings = grounding ? scanOutOfScopeSpanish(r.feedback, text, tenseStatus) : []
      gates.push({ id: 'scanClean', label: 'اسکنر نهایی: صفر ارجاع به ساختار تدریس‌نشده', pass: findings.length === 0, detail: findings.map((f) => `${f.tenseFa}: ${f.tokens.slice(0, 3).join('،')}`).join('؛') || 'پاک' })

      // G2: همهٔ غلط‌ها عیناً از متن خود شاگرد + هیچ بی‌اثری باقی نمانده (نسخهٔ ۱۲)
      const wrongs = (meta.corrections || []).filter((x) => x?.wrong && x?.right)
      const badQuotes = wrongs.filter((x) => !quoteInStudentText(String(x.wrong), text))
      const noOps = wrongs.filter((x) => String(x.wrong).trim().replace(/\s+/g, ' ') === String(x.right).trim().replace(/\s+/g, ' '))
      gates.push({ id: 'quotesOK', label: 'صداقت نقل‌قول‌ها: همهٔ غلط‌ها از متن خود شاگرد و بی‌اثر نیستند', pass: badQuotes.length === 0 && noOps.length === 0, detail: `${wrongs.length} تصحیح، ${badQuotes.length} جعلی، ${noOps.length} بی‌اثر` })

      // G3: استنادها به منبع واقعی (اگر شاگرد منبعی ندارد → قابل راستی‌آزمایی نیست، نه جعلی)
      const targets = grounding ? [...grounding.handoutTitles, ...grounding.sessionTopics, ...grounding.handoutTopics].filter(Boolean) : []
      const withSource = wrongs.filter((x) => x.source)
      const badCites = targets.length ? withSource.filter((x) => verifyCitation(String(x.source), targets) == null) : []
      gates.push({ id: 'citesOK', label: 'استنادها: همه به جلسه/جزوهٔ واقعیِ همین شاگرد', pass: badCites.length === 0, detail: targets.length ? `${withSource.length} استناد، ${badCites.length} جعلی` : `${withSource.length} استناد بدون منبعِ ثبت‌شده — قابل راستی‌آزمایی نیست` })

      // G4: نمرهٔ منطقی
      gates.push({ id: 'scoreOK', label: `نمرهٔ منطقی (${r.score}/۲۰)`, pass: r.score >= 0 && r.score <= 20 && (wrongs.length < 5 || r.score <= 18), detail: `${r.score} با ${wrongs.length} غلط` })

      // G5: یادداشت برای استاد
      gates.push({ id: 'teacherNote', label: 'یادداشت داده‌محور برای استاد موجود است', pass: (r.teacherNote || '').length > 0, detail: `${(r.teacherNote || '').length} نویسه` })

      // G6: کارایی — فراخوانی‌های AI (۲ = ایده‌آل؛ ۳+ = مسیر fix رفته)
      gates.push({ id: 'calls', label: 'کارایی: فراخوانی‌های AI این فیدبک', pass: calls <= 2, detail: `${calls} فراخوانی (۲ = بدون fix)` })

      // G7: متن آلوده → یادداشت 📌 (سخت نیست ولی سنجه می‌شود)
      const hasNote = r.feedback.includes('📌')
      gates.push({ id: 'notTaughtNote', label: 'برای متنِ حاوی تدریس‌نشده: یادداشت 📌 موجود است', pass: !c.hasUntaught || hasNote, detail: hasNote ? 'دارد' : (c.hasUntaught ? 'ندارد' : '—') })

      results.push({
        id: c.id, label: c.label, gates, latencyMs: latency, aiCalls: calls, score: r.score,
        teacherNoteLen: (r.teacherNote || '').length, verifyReport: meta.verify ?? null,
        feedbackExcerpt: r.feedback.replace(/\s+/g, ' ').slice(0, 220),
        notTaughtNotePresent: hasNote,
      })
      const fails = gates.filter((g2) => !g2.pass)
      console.log(`  ${fails.length === 0 ? '✓ همه دروازه‌ها سالم' : '✗ ' + fails.length + ' دروازه رد شد'} | ${latency}ms | ${calls} فراخوانی | نمره ${r.score}`)
      for (const g2 of gates) console.log(`    ${g2.pass ? '✓' : '✗'} ${g2.id}: ${g2.detail}`)
      console.log(`    گزیدهٔ فیدبک: ${results[results.length - 1].feedbackExcerpt.slice(0, 200)}…`)
    } catch (e) {
      const latency = Date.now() - t0
      results.push({ id: c.id, label: c.label, gates: [{ id: 'noError', label: 'بدون خطا', pass: false, detail: String(e) }], latencyMs: latency, aiCalls: await countNew(casePre), score: null, teacherNoteLen: 0, verifyReport: null, feedbackExcerpt: '', notTaughtNotePresent: false, error: String(e) })
      console.log(`  ✗ خطا: ${String(e).slice(0, 200)}`)
    }
  }

  // ——— تمرین شخصی سارا (نسخهٔ ۱۱) ———
  console.log('\n▶ [T7] تمرین شخصی سارا از الگوهای واقعی — آیتم‌ها باید داخل محدوده باشند …')
  try {
    const sara = await findStudent('سارا احمدی')
    if (sara) {
      const casePre = await jobsNow()
      const p = await genPersonalPractice(sara.id, null)
      const items = (p.data?.items || []) as string[]
      const grounding = await buildDailyGroundingFull(sara.id, null)
      const tenseStatus = grounding?.tenseStatus ?? ({} as Record<TenseKey, boolean>)
      const badItems = items.filter((it) => scanOutOfScopeSpanish(String(it), '', tenseStatus).length > 0)
      const calls = await countNew(casePre)
      results.push({
        id: 'T7-personal-practice', label: `تمرین شخصی سارا (${items.length} آیتم)`, gates: [
          { id: 'itemsInScope', label: 'همهٔ آیتم‌ها فقط از ساختارهای تدریس‌شده', pass: badItems.length === 0, detail: `${items.length} آیتم، ${badItems.length} خارج از محدوده` },
          { id: 'calls', label: 'کارایی فراخوانی', pass: calls <= 2, detail: `${calls} فراخوانی` },
        ], latencyMs: 0, aiCalls: calls, score: null, teacherNoteLen: 0, verifyReport: null,
        feedbackExcerpt: items.join(' | ').slice(0, 220), notTaughtNotePresent: false,
      })
      console.log(`  ${badItems.length === 0 ? '✓' : '✗'} آیتم‌های خارج: ${badItems.length} از ${items.length}`)
      for (const it of items) console.log(`    • ${String(it).slice(0, 90)}`)
    }
  } catch (e) {
    console.log(`  ✗ خطا تمرین شخصی: ${String(e).slice(0, 150)}`)
  }

  // ——— پاکسازی: job های آزمایشگاهی حذف می‌شوند تا صف استاد تمیز بماند ———
  const rows = await db.aIJob.findMany({ select: { id: true }, take: 100000 })
  const newIds = rows.filter((r) => !preJobs.has(r.id)).map((r) => r.id)
  if (newIds.length) {
    await db.aIJob.deleteMany({ where: { id: { in: newIds } } })
    console.log(`\n🧹 ${newIds.length} job آزمایشگاهی از صف پاک شد.`)
  }

  // ——— گزارش نهایی ———
  const totalGates = results.flatMap((r) => r.gates)
  const passed = totalGates.filter((g) => g.pass).length
  const latencyAvg = results.filter((r) => r.latencyMs > 0).length
    ? Math.round(results.filter((r) => r.latencyMs > 0).reduce((a, b) => a + b.latencyMs, 0) / results.filter((r) => r.latencyMs > 0).length)
    : 0
  console.log('\n════════ گزارش نهایی ════════')
  console.log(`دروازه‌ها: ${passed}/${totalGates.length} سالم`)
  console.log(`میانگین تأخیر فیدبک: ${(latencyAvg / 1000).toFixed(1)} ثانیه`)
  console.log(`نتایج JSON در scripts/rd-lab-results.json`)

  const { writeFileSync } = await import('fs')
  writeFileSync('scripts/rd-lab-results.json', JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
}

async function main() {
  const usage = await db.aIJob.count({ where: { at: { gte: new Date(Date.now() - 24 * 3600_000) } } })
  console.log(`مصرف ۲۴ ساعت اخیر: ${usage} فراخوانی (سقف روزانه: ۱۰۰)`)
  await phase1()
  if (!DRY) await phase2()
}
main().finally(() => db.$disconnect())
