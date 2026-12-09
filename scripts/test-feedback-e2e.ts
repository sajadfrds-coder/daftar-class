/**
 * تست end-to-end موتور فیدبک نسخهٔ ۱۰ — سناریوی واقعی شکایت استاد:
 * شاگردی که گذشته به او تدریس نشده، متن روزانه با فعل‌های گذشته می‌فرستد.
 * انتظار: هیچ تصحیح/تحسین/آموزشی برای گذشته نمی‌آید؛ فقط notTaughtNote کوتاه.
 */
import { db } from '../src/lib/db'
import { buildDailyGroundingFull, dailyTextFeedback } from '../src/lib/ai'

async function main() {
  // سارا احمدی — A1.2 با ۶ جلسه فقط-حاضر (خانواده، فعل‌های -ar حاضر، ser)
  const sara = await db.student.findFirst({ where: { name: { contains: 'سارا' } }, select: { id: true, name: true, level: true, teacherId: true } })
  if (!sara) { console.log('سارا پیدا نشد'); process.exit(1) }
  console.log(`شاگرد: ${sara.name} (${sara.level}) — id: ${sara.id}`)

  const g = await buildDailyGroundingFull(sara.id, sara.teacherId)
  if (g) {
    console.log(`\nزمینه ساخته شد — جلسات: ${g.sessionCount}، جزوه: ${g.handoutCount}، خالی: ${g.scopeEmpty}`)
    console.log(`ممنوع‌ها: ${g.forbiddenTenses.map((t) => t.fa).join('، ')}`)
  }

  // متنِ شاگرد: ترکیبی از حاضرِ درست (آموخته‌شده) + گذشتهٔ تدریس‌نشده (fui، comí) + غلط املاء (dia)
  const text = 'Hola! Me llamo Sara. Yo soy de Irán. Mi hermana es alta. Hoy fui a la escuela y comí una manzana. Me gusta el espanol. Que dia bonito!'

  console.log('\n⏳ تولید فیدبک با موتور واقعی (این ممکن است ۱-۲ دقیقه طول بکشد)…')
  const t0 = Date.now()
  const r = await dailyTextFeedback(
    { id: sara.id, name: sara.name, level: sara.level, teacherId: sara.teacherId },
    text,
    g,
    { teacherId: sara.teacherId ?? undefined },
  )
  console.log(`\n✅ تمام شد در ${Math.round((Date.now() - t0) / 1000)} ثانیه — نمره: ${r.score}/20\n`)
  console.log('—————— فیدبک شاگرد ——————')
  console.log(r.feedback)
  console.log('\n—————— یادداشت استاد ——————')
  console.log(r.teacherNote || '(خالی)')

  // ——— بررسی خودکار قواعد ———
  let ok = true
  const fb = r.feedback
  if (/گذشته|indefinido|pret[eé]rito|imperfecto/i.test(fb) && /«(fui|comí)» ←/.test(fb)) { console.log('\n✗ خطا: فعل گذشته در جدول تصحیح آمده!'); ok = false }
  if (/fui|comí/.test(fb) && !/تدریس نشده|جلسات بعدی|آینده/.test(fb)) { console.log('\n✗ خطا: فعل گذشته بدون توضیح «تدریس‌نشده» در فیدبک آمده!'); ok = false }
  if (/espanol|día/.test(fb)) { console.log('✓ تصحیح املاء (espanol→español / dia→día) احتمالاً آمده — مجاز است') }
  console.log(ok ? '\n===== نتیجه: فیدبک compliant با محدوده =====' : '\n===== نتیجه: هنوز نقض دارد =====')
  await db.$disconnect?.()
  process.exit(ok ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
