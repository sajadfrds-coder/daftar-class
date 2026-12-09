/**
 * تست میدانیِ نسخهٔ ۸ — استناد کامل به جزوه + ممنوعیت مبحث تدریس‌نشده
 *
 * سناریو (دقیقاً مشکل گزارش‌شدهٔ استاد):
 *   شاگرد A1 که فقط «حال + ser/estar + حرف تعریف» یاد داده شده؛
 *   متن روزانه‌اش پر است از زمان گذشته (تدریس‌نشده) + یک غلط ser/estar (تدریس‌شده).
 *
 * انتظار:
 *   • زمینه شامل «متن کامل» جزوه باشد (نه خلاصهٔ ۲۲۰ کاراکتری)
 *   • غلط «soy en casa → estoy en casa» با استناد به جزوه/جلسهٔ ser-estar اصلاح شود
 *   • زمان گذشته نه در جدول غلط‌ها بیاید، نه آموزش/تصحیح/تمرینش داده شود
 *
 * پاک‌سازی: هر دادهٔ ساخته‌شده در finally حذف می‌شود + جزوهٔ تستیِ جلسهٔ قبل پاک می‌شود.
 */
import { db } from '../src/lib/db'
import { analyzeHandoutContent, buildDailyGroundingFull, dailyTextFeedback } from '../src/lib/ai'

const MARK = 'SCOPE821'

const HANDOUT_CONTENT = `El presente de indicativo — فعل‌های حال
Usos: rutinas y verdades generales. Yo estudio español. Nosotros hablamos en clase.
Verbos regulares: -ar → hablo, hablas, habla, hablamos, habláis, hablan | -er → como, comes, come | -ir → vivo, vives, vive.
Ser y estar: soy, eres, es, somos, sois, son | estoy, estás, está, estamos, estáis, están.
Ser para identidad y características: Yo soy Sara. Ella es simpática. El libro es nuevo.
Estar para ubicación y estado temporal: Yo estoy en casa. Ella está cansada. La casa está limpia.
Artículos: el chico, la chica, los chicos, las chicas.
Saludos: ¡Hola! ¿Qué tal? Buenos días. Mucho gusto. Me llamo Sara. ¿Y tú?
Vocabulario: la casa (خانه), la clase (کلاس), el libro (کتاب), cansado/a (خسته), feliz (خوشحال), limpio/a (تمیز), nuevo/a (جدید).
FIN-DEL-HANDOUT-${MARK}`

const DAILY_TEXT = 'Hola profesor. Ayer yo fui al parque con mi hermana. Nosotros comimos helado y después yo hice mi tarea. Ahora yo soy en casa y mi hermana está cansada. Yo soy feliz porque mi hermana es muy simpática.'

async function main() {
  // ——— ۰) پاک‌سازی جزوهٔ تستیِ جلسهٔ قبل (آلوده‌کنندهٔ فیدبک همهٔ شاگردها) ———
  const oldHandouts = await db.handout.findMany({ where: { title: { contains: 'گذشتهٔ ساده' }, teacherId: null } })
  for (const oh of oldHandouts) {
    if (oh.content.startsWith('Pretérito indefinido')) {
      await db.handout.delete({ where: { id: oh.id } })
      await db.aIJob.deleteMany({ where: { kind: 'handout_analysis' } })
      console.log(`۰) ✓ جزوهٔ تستی قدیمی «${oh.title}» + تحلیلش پاک شد (منبع آلودگی فیدبک‌ها)`)
    }
  }

  // ——— ۱) شاگرد تست ———
  const student = await db.student.create({
    data: { name: `تست محدوده ${MARK}`, level: 'A1.2', token: `scope-${MARK}-${Date.now()}` },
  })
  console.log(`۱) ✓ شاگرد تست: ${student.name} (سطح A1.2 — تست نگاشت زیرگروهی هم می‌شود)`)

  try {
    // ——— ۲) جلسات: فقط حال/ser-estar/حرف تعریف — هیچ گذشته‌ای تدریس نشده ———
    for (let i = 0; i < 3; i++) {
      await db.session.create({
        data: {
          studentId: student.id,
          date: new Date(Date.now() - (2 - i) * 86400_000),
          durationMin: 60,
          topics: ['ضمیرهای شخصی و سلام و احوال‌پرسی', 'فعل ser و estar — کاربرد و تفاوت', 'حرف تعریف el/la و جمع اسم‌ها'][i],
        },
      })
    }
    console.log('۲) ✓ ۳ جلسه ثبت شد (هیچ‌کدام گذشته ندارد)')

    // ——— ۳) جزوهٔ تست + تحلیل AI (تست فیلد جدید topics) ———
    const title = `حال و تعارف — ${MARK}`
    let analysisJson: string | null = null
    try {
      const a = await analyzeHandoutContent(HANDOUT_CONTENT, title, 'A1', null)
      analysisJson = JSON.stringify(a.data)
      console.log(`۳) ✓ تحلیل جزوه — topics جدید: ${(a.data.topics || []).join('، ')}`)
    } catch (e) {
      console.log(`۳) ⚠ تحلیل جزوه نشد (${e instanceof Error ? e.message.slice(0, 80) : '?'}) — بدون تحلیل ادامه می‌دهیم`)
    }
    const handout = await db.handout.create({
      data: { title, level: 'A1', tags: 'حال، ser/estar', content: HANDOUT_CONTENT, analysis: analysisJson, analyzedAt: analysisJson ? new Date() : null },
    })

    // ——— ۴) یک تکلیف باز ———
    await db.task.create({
      data: {
        studentId: student.id,
        title: 'تمرین ser و estar',
        items: {
          create: [
            { text: 'با ser پنج جمله دربارهٔ خودت بنویس', order: 0 },
            { text: 'جای خالی‌های estar را پر کن', order: 1 },
          ],
        },
      },
    })
    console.log('۴) ✓ تکلیف باز ثبت شد')

    // ——— ۵) زمینهٔ کامل ———
    const grounding = await buildDailyGroundingFull(student.id, null)
    if (!grounding) throw new Error('زمینه ساخته نشد')
    console.log('\n——— زمینه (۱۴۰۰ کاراکتر اول) ———')
    console.log(grounding.text.slice(0, 1400))
    console.log('——— … ———\n')

    const hasFullHandout = grounding.text.includes(`FIN-DEL-HANDOUT-${MARK}`)
    const hasSession1 = grounding.text.includes('فعل ser وestar'.replace(' وestar', ' و estar')) || grounding.text.includes('ser و estar')
    const hasSession2 = grounding.text.includes('حرف تعریف el/la')
    const hasTask = grounding.text.includes('تمرین ser و estar')
    console.log(`۵) متن کامل جزوه در زمینه: ${hasFullHandout ? '✓' : '✗ (خطا!)'}`)
    console.log(`   جلسات در زمینه: ser/estar=${hasSession1 ? '✓' : '✗'} | حرف تعریف=${hasSession2 ? '✓' : '✗'} | تکلیف=${hasTask ? '✓' : '✗'}`)

    // ——— ۶) فیدبک ———
    console.log('\n۶) در حال ساخت فیدبک (فراخوانی اصلی + ممیزی مستقل)…')
    const t0 = Date.now()
    const fb = await dailyTextFeedback(
      { id: student.id, name: student.name, level: student.level, teacherId: student.teacherId },
      DAILY_TEXT,
      grounding,
      { teacherId: student.teacherId },
    )
    console.log(`   ✓ در ${Date.now() - t0}ms — نمره: ${fb.score}/20`)
    console.log('\n——— فیدبک نهایی ———')
    console.log(fb.feedback)
    console.log('——— پایان فیدبک ———\n')

    // ——— ۷) بررسی‌های خودکار ———
    const f = fb.feedback
    const taughtFixed = /estoy|estar|سر و استار|استار/i.test(f)
    console.log(`۷) اصلاح ser/estar (تدریس‌شده): ${taughtFixed ? '✓ هست' : '⚠ نیست — دستی ببین'}`)

    const pastPatterns = [/pretérito/i, /پرتوریتو|پیریتو|پیرِیتو/, /indefinido|imperfecto/i, /گذشتهٔ ساده|زمان گذشته/]
    for (const p of pastPatterns) {
      const m = f.match(new RegExp(`.{0,70}${p.source}.{0,70}`, 'is'))
      if (m) console.log(`   ⚠ اشاره به «گذشته» در فیدبک (برای داوری دستی): …${m[0].replace(/\s+/g, ' ')}…`)
    }
    for (const verb of ['fui', 'comimos', 'hice']) {
      const idx = f.toLowerCase().indexOf(verb)
      if (idx >= 0) {
        console.log(`   ⚠ فعل تدریس‌نشده «${verb}» در فیدبک آمده (باید تصحیح/آموزش نشده باشد): …${f.slice(Math.max(0, idx - 60), idx + 70).replace(/\s+/g, ' ')}…`)
      }
    }

    // ——— ۸) گزارش ممیزی ———
    const auditJob = await db.aIJob.findFirst({ where: { kind: 'daily_text_audit', studentId: student.id }, orderBy: { at: 'desc' } })
    if (auditJob) {
      console.log(`۸) ممیزی مستقل: ${auditJob.status === 'done' ? 'اجرا شد ✓' : `خطا: ${auditJob.error ?? '?'}`}`)
      const out = auditJob.output || ''
      const okMatch = out.match(/"ok"\s*:\s*(true|false)/)
      if (okMatch) console.log(`   ok=${okMatch[1]}${okMatch[1] === 'false' ? ' → نسخهٔ اصلاح‌شده جایگزین شد' : ' → بدون نقض'}`)
    } else {
      console.log('۸) ممیزی مستقل: اجرا نشد (نباید پیش بیاید)')
    }
  } finally {
    // ——— ۹) پاک‌سازی کامل ———
    await db.aIJob.deleteMany({ where: { OR: [{ studentId: student.id }, { prompt: { contains: MARK } }] } })
    await db.handout.deleteMany({ where: { title: { contains: MARK } } })
    await db.student.delete({ where: { id: student.id } })
    console.log(`\n۹) ✓ پاک‌سازی: شاگرد + جلسات + تکلیف + جزوهٔ «${MARK}» + کارهای AI حذف شدند`)
    console.log(`   وضعیت نهایی DB — جزوات: ${await db.handout.count()} | شاگردها: ${await db.student.count()}`)
  }
}

main().catch((e) => { console.error('FATAL', e); process.exit(1) }).finally(() => db.$disconnect?.())
