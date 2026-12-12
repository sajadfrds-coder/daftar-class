/**
 * دور ۲۰ — بازتولید باگ: ردیف‌های فرزندِ بدون گارد FK در applySyncPayload
 * سناریوی زندهٔ دیده‌شده در run.log: scheduledMessage.upsert → Foreign key constraint violated
 * سه جدولِ دارای CONSTRAINT واقعی در DB اما بی‌گارد در سینک: ScheduledMessage / GradeEntry / VocabCard
 */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { applySyncPayload, type SyncPayload } from '@/lib/sync'

let pass = 0, fail = 0
const check = (ok: boolean, name: string, detail = '') => {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; console.log(`❌ ${name} — ${detail}`) }
}

// شاگرد واقعی برای مقایسه (باید سالم اعمال شود)
const realStudent = {
  id: 'r20-student-real', name: 'داور۲۰-والد-واقعی', token: randomBytes(10).toString('hex'),
  parentToken: randomBytes(16).toString('hex'), status: 'active', xp: 0,
  updatedAt: new Date(Date.now() - 5_000).toISOString(),
}

// شاگرد ارواح: نه در payload (به‌عمد فقط در scheduled می‌آید) نه در DB
const GHOST = 'r20-ghost-student'

const p = {
  v: 15, from: 'cloud', fp: 'r20-repro', students: [realStudent],
  scheduled: [
    { id: 'r20-sched-ghost', text: 'یادآوری برای شاگرد ارواح', at: new Date().toISOString(), target: 'one', studentId: GHOST, updatedAt: new Date().toISOString() },
    { id: 'r20-sched-real', text: 'یادآوری برای شاگرد واقعی', at: new Date().toISOString(), target: 'one', studentId: realStudent.id, updatedAt: new Date().toISOString() },
    { id: 'r20-sched-broadcast', text: 'پیام همگانی بدون شاگرد', at: new Date().toISOString(), target: 'all', studentId: null, updatedAt: new Date().toISOString() },
  ],
  grades: [
    { id: 'r20-grade-ghost', studentId: GHOST, title: 'نمرهٔ ارواح', score: 18, maxScore: 20, kind: 'exam', at: new Date().toISOString(), updatedAt: new Date().toISOString() },
    { id: 'r20-grade-real', studentId: realStudent.id, title: 'نمرهٔ واقعی', score: 19, maxScore: 20, kind: 'exam', at: new Date().toISOString(), updatedAt: new Date().toISOString() },
  ],
  vocab: [
    { id: 'r20-vocab-ghost', studentId: GHOST, front: 'ghost', back: 'روح', updatedAt: new Date().toISOString() },
    { id: 'r20-vocab-real', studentId: realStudent.id, front: 'real', back: 'واقعی', updatedAt: new Date().toISOString() },
  ],
} as unknown as SyncPayload

try {
  const stats = await applySyncPayload(p)
  console.log('— stats:', JSON.stringify(stats))

  const schedGhost = await db.scheduledMessage.findUnique({ where: { id: 'r20-sched-ghost' } })
  const schedReal = await db.scheduledMessage.findUnique({ where: { id: 'r20-sched-real' } })
  const schedBcast = await db.scheduledMessage.findUnique({ where: { id: 'r20-sched-broadcast' } })
  const gradeGhost = await db.gradeEntry.findUnique({ where: { id: 'r20-grade-ghost' } })
  const gradeReal = await db.gradeEntry.findUnique({ where: { id: 'r20-grade-real' } })
  const vocabGhost = await db.vocabCard.findUnique({ where: { id: 'r20-vocab-ghost' } })
  const vocabReal = await db.vocabCard.findUnique({ where: { id: 'r20-vocab-real' } })

  check(schedGhost === null, 'scheduled ارواح: ردیف ساخته نشد (پیش از هر چیز — چون FK رد می‌کند)', `row=${!!schedGhost}`)
  check(schedReal !== null, 'scheduled واقعی: اعمال شد', `row=${!!schedReal}`)
  check(schedBcast !== null, 'scheduled همگانی (studentId=null): اعمال شد', `row=${!!schedBcast}`)
  check(gradeGhost === null, 'grade ارواح: ردیف ساخته نشد', `row=${!!gradeGhost}`)
  check(gradeReal !== null, 'grade واقعی: اعمال شد', `row=${!!gradeReal}`)
  check(vocabGhost === null, 'vocab ارواح: ردیف ساخته نشد', `row=${!!vocabGhost}`)
  check(vocabReal !== null, 'vocab واقعی: اعمال شد', `row=${!!vocabReal}`)

  console.log(`\n===== دور۲۰ بازتولید: ${pass} موفق | ${fail} خطا =====`)
  console.log('⚠️ اگر در خروجی بالا خطای FK دیدی = باگ زنده است')
} finally {
  await db.scheduledMessage.deleteMany({ where: { id: { in: ['r20-sched-ghost', 'r20-sched-real', 'r20-sched-broadcast'] } } })
  await db.gradeEntry.deleteMany({ where: { id: { in: ['r20-grade-ghost', 'r20-grade-real'] } } })
  await db.vocabCard.deleteMany({ where: { id: { in: ['r20-vocab-ghost', 'r20-vocab-real'] } } })
  await db.student.deleteMany({ where: { id: 'r20-student-real' } }).catch(() => {})
  console.log('🧹 پاک شد')
  await db.$disconnect()
}
process.exit(fail === 0 ? 0 : 1)
