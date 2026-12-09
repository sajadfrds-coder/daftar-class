/**
 * تست یک‌سرهٔ نسخهٔ ۷ — تحلیل جزوه + زمینهٔ روزانه + فیدبک متن روزانه
 */
import { db } from '../src/lib/db'
import { analyzeHandoutContent, buildDailyGrounding, dailyTextFeedback } from '../src/lib/ai'

async function main() {
  // ——— ۱) تحلیل جزوهٔ نمونه ———
  const handoutText = `Pretérito indefinido — pasado simple
Usos: acciones terminadas en un momento concreto del pasado.
Ayer fui al cine con mis amigos. Compramos palomitas y vimos una película española.
Marcadores: ayer, anoche, el mes pasado, en 2019, hace dos años.
Verbos irregulares: ir→fui, ser→fui, hacer→hice, tener→tuve, estar→estuve, venir→vine.
Contraste con pretérito imperfecto: mientras = mientras yo estudiaba, mi hermana escuchaba música.`

  console.log('۱) تحلیل جزوه…')
  const t0 = Date.now()
  const analysis = await analyzeHandoutContent(handoutText, 'پرايتوريتو — گذشتهٔ ساده', 'A2', null)
  console.log(`   ✓ در ${Date.now() - t0}ms`)
  console.log('   خلاصه:', analysis.data.summary?.slice(0, 120))
  console.log('   واژگان:', (analysis.data.keyVocab || []).slice(0, 4).map((v) => `${v.es}=${v.fa}`).join('، '))
  console.log('   گرامر:', (analysis.data.grammarPoints || []).slice(0, 2).join(' | ').slice(0, 120))

  // ——— ۲) ساخت جزوه در DB تا زمینه آن استفاده شود ———
  const studentCount = await db.student.count()
  let student = await db.student.findFirst({ where: { archived: false }, orderBy: { createdAt: 'asc' } })
  if (!student) {
    console.log('   شاگردی نیست — شاگرد تست می‌سازم')
    student = await db.student.create({
      data: { name: 'شاگرد تست دیاریو', level: 'A2', token: 'test-diario-' + Date.now() },
    })
  }
  console.log(`۲) شاگرد: ${student.name} (${student.level}) — کل شاگردها: ${studentCount}`)

  // جزوه واقعی در DB
  await db.handout.create({
    data: {
      title: 'پرايتوريتو — گذشتهٔ ساده',
      level: 'A2',
      tags: 'گرامر,گذشته',
      content: handoutText,
      analysis: JSON.stringify(analysis.data),
      analyzedAt: new Date(),
    },
  })
  console.log('   ✓ جزوه در DB ثبت شد')

  // ——— ۳) زمینه + فیدبک ———
  console.log('۳) ساخت زمینهٔ روزانه…')
  const grounding = await buildDailyGrounding(student.id, null)
  console.log('——— زمینه ———')
  console.log(grounding.slice(0, 700))
  console.log('——— پایان زمینه ———')

  console.log('۴) فیدبک متن روزانه…')
  const t1 = Date.now()
  const fb = await dailyTextFeedback(
    { id: student.id, name: student.name, level: student.level, teacherId: student.teacherId },
    'Ayer yo fui a la escuela y despues de la clase yo hice mi tarea. Mi hermana estaba escuchando musica mientras yo estudiaba. Fue un dia muy bueno y yo estaba feliz.',
    grounding,
    { teacherId: student.teacherId },
  )
  console.log(`   ✓ در ${Date.now() - t1}ms — نمره: ${fb.score}/20`)
  console.log('——— فیدبک ———')
  console.log(fb.feedback.slice(0, 1200))
  console.log('——— پایان ———')
}

main().catch((e) => { console.error('FATAL', e); process.exit(1) }).finally(() => db.$disconnect?.())
