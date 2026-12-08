/**
 * دود-تست محدودهٔ واقعی — بدون فراخوانی AI؛ فقط buildStudentScope روی دیتای زنده
 * نشان می‌دهد برای هر شاگرد واقعی چه زمان‌هایی مجاز/ممنوع تشخیص داده می‌شود.
 */
import { buildStudentScope } from '../src/lib/ai'
import { db } from '../src/lib/db'

async function main() {
  const students = await db.student.findMany({
    where: { archived: false },
    select: { id: true, name: true, level: true },
    take: 15,
  })
  console.log(`شاگردهای فعال: ${students.length}`)
  for (const s of students) {
    const scope = await buildStudentScope(s.id, null)
    if (!scope) { console.log(`— ${s.name}: scope نامعتبر`); continue }
    const allowed = scope.allowedTenseNames.map((t) => t.es)
    const forbidden = scope.forbiddenTenses.map((t) => t.es)
    console.log(`\n◉ ${s.name} (سطح ${s.level || '—'})`)
    console.log(`   جلسات: ${scope.sessions.length} | جزوه‌ها: ${scope.handouts.length} (تخصیصی: ${scope.handouts.filter((h) => h.match === 'assigned').length})`)
    console.log(`   موضوعات اخیر: ${scope.sessions.slice(0, 3).map((x) => x.topics).join(' ؛ ') || '—'}`)
    console.log(`   زمان‌های مجاز: ${allowed.length ? allowed.join('، ') : 'هیچ'}`)
    console.log(`   زمان‌های ممنوع: ${forbidden.length ? forbidden.join('، ') : '—'}`)
  }
  await db.$disconnect?.()
}

main().catch((e) => { console.error(e); process.exit(1) })
