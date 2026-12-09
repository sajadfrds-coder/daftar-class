import { PrismaClient } from '@prisma/client'
import { buildDailyGroundingFull, studentTextHasOutOfScope, scanOutOfScopeSpanish } from '../src/lib/ai'
const db = new PrismaClient()

async function main() {
  const tests: [string, string][] = [
    ['سارا احمدی', 'Hola! Me llamo Sara. Yo soy estudiante. Ayer estudié español en casa. Fui al parque con mi hermana y comimos helado. Mi madre preparar la cena hoy.'],
    ['نگار کریمی', 'Espero que tengas un buen día en el trabajo. Te recomiendo que practiques español cada día. Mi jefe quiere que yo trabajo menos. Ayer escribí un email formal a un cliente.'],
  ]
  for (const [name, text] of tests) {
    const s = await db.student.findFirst({ where: { name, archived: false } })
    if (!s) { console.log(`✗ ${name} پیدا نشد`); continue }
    const g = await buildDailyGroundingFull(s.id, null)
    if (!g) { console.log(`✗ ${name}: زمینه نیست`); continue }
    const detected = studentTextHasOutOfScope(text, g.tenseStatus)
    const findings = scanOutOfScopeSpanish(text, '', g.tenseStatus)
    console.log(`\n[${name}] تشخیص کد از متن: ${detected ? 'آلوده ✓' : 'پاک ✗'}`)
    console.log(`  یافته‌ها: ${findings.map((f) => `${f.tenseFa} [${f.tokens.slice(0, 5).join('، ')}]`).join(' | ') || '—'}`)
    console.log(`  وضعیت زمان‌ها: ${JSON.stringify(g.tenseStatus)}`)
  }
}
main().finally(() => db.$disconnect())
