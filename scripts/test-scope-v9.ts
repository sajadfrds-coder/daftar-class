/**
 * تست موتور محدودهٔ نسخهٔ ۹ — بدون فراخوانی AI:
 *  ۱) buildStudentScope برای شاگرد بدون سوابق (مبینا) و شاگرد با جلسات
 *  ۲) buildDailyGroundingFull — متن زمینه + فهرست سیاه
 *  ۳) scanOutOfScopeSpanish — اسکنر قطعی روی یک فیدبک بدعمد غلط
 *  ۴) computeHandoutReach — وضعیت تخصیص جزوه‌ها
 */
import { db } from '@/lib/db'
import {
  buildStudentScope, buildDailyGroundingFull, scanOutOfScopeSpanish,
  computeHandoutReach, type TenseKey,
} from '@/lib/ai'

async function main() {
  const students = await db.student.findMany({ where: { archived: false }, select: { id: true, name: true } })
  console.log('شاگردها:', students.map((s) => s.name).join('، '))

  for (const s of students) {
    const scope = await buildStudentScope(s.id, null)
    if (!scope) { console.log(`— ${s.name}: scope null`); continue }
    const forbidden = scope.forbiddenTenses.map((t) => t.fa)
    console.log(`\n=== ${s.name} (سطح ${scope.student.level}) ===`)
    console.log(`جلسات: ${scope.sessions.length} | جزوه‌های در محدوده: ${scope.handouts.length}`)
    if (scope.handouts.length) console.log('جزوه‌ها:', scope.handouts.map((h) => `${h.title} [${h.match}]`).join('، '))
    console.log('ممنوع:', forbidden.length ? forbidden.join('، ') : '(هیچ)')
    console.log('scopeEmpty:', scope.scopeEmpty)
  }

  // ——— تست grounding برای مبینا (شاگرد بدون سوابق) ———
  const mobina = students.find((s) => s.name === 'مبینا')
  if (mobina) {
    const g = await buildDailyGroundingFull(mobina.id, null)
    console.log('\n===== grounding مبینا (گزیده) =====')
    console.log(g?.text.slice(0, 1200))
    console.log('... [scopeDigest]:')
    console.log(g?.scopeDigest)

    // ——— اسکنر روی فیدبک بدعمد ———
    const badFeedback = `مبینا عزیز، متن قشنگی نوشتی!
۱) غلط‌ها:
• «yo estudio» ← «estudié» — در گذشتهٔ ساده باید از Pretérito indefinido استفاده کنی (گرامر) | منبع: طبق قاعدهٔ pasado simple
• «dia» ← «día» — آکسان لازم دارد (املاء)
۲) تمرین فردا: «Ayer comí paella» — دیروز پائلا خوردم. «Mañana viajaré a Madrid» — فردا به مادرید سفر می‌کنم.`
    const studentText = 'Hoy es un dia muy bueno. Por la manana yo estudio espanol y por la tarde yo fui al parque con mi hermana. Comimos helado.'
    const tenseStatus = {} as Record<TenseKey, boolean>
    if (g) Object.assign(tenseStatus, g.tenseStatus)
    const findings = scanOutOfScopeSpanish(badFeedback, studentText, tenseStatus)
    console.log('\n===== یافته‌های اسکنر روی فیدبک بدعمد =====')
    if (!findings.length) console.log('هیچی پیدا نشد!')
    for (const f of findings) console.log(`🚩 ${f.tenseFa} → ${f.tokens.join('، ')}`)
  }

  // ——— reach ———
  const reach = await computeHandoutReach(null)
  console.log('\n===== computeHandoutReach =====')
  console.log('تعداد جزوه‌ها:', Object.keys(reach.byHandout).length, '| شاگردها:', reach.students.length)
  for (const [hid, r] of Object.entries(reach.byHandout)) {
    console.log(`${hid.slice(-6)}: assigned=${r.assigned.length} inferred=${r.inferred.length} blocked=${r.blocked.length}`)
  }

  await db.$disconnect?.()
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1) })
