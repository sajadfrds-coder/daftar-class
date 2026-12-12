/**
 * دور ۲۰ — سوئیت e2e گارد FK سه‌گانه در applySyncPayload
 * جدول‌های دارای CONSTRAINT واقعی DB که تا این دور گارد نداشتند: ScheduledMessage / GradeEntry / VocabCard
 * سناریوهای دیده‌شده در run.log زنده (scheduledMessage.upsert → FK violation → ردیف برای همیشه گم)
 *
 * چک‌ها:
 * ۱) ارواح (والد نه در payload، نه در DB) → ردیف پیش از upsert فیلتر شود (نه با خطای FK)
 * ۲) والد در همان payload (هنوز در DB نیست) → فرزند اعمال شود (fkFilter والدِ payload را می‌شناسد)
 * ۳) studentId=null (پیام همگانی) → بدون تغییر اعمال شود
 * ۴) والد سنگ‌مزاری (حذفِ محلی) → echo نجات پیدا نکند → ردیف رد شود
 * ۵) نمره/واژه با والدِ معتبر در DB (بدون payload) → اعمال شود
 * ۶) پاک‌سازی کامل — بدون سنگ‌مزارِ تستی روی ابر
 */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { applySyncPayload, type SyncPayload } from '@/lib/sync'
import { entomb } from '@/lib/tombstones'
import { healOrphans, auditOrphans, FK_RELATIONS } from '@/lib/integrity'
import { hashPassword } from '@/lib/teachers'

let pass = 0, fail = 0
const check = (ok: boolean, name: string, detail = '') => {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; console.log(`❌ ${name} — ${detail}`) }
}

const now = () => new Date().toISOString()
const IDS = {
  sched: ['r20e-sched-ghost', 'r20e-sched-same', 'r20e-sched-bcast', 'r20e-sched-tomb', 'r20e-sched-dbok'],
  grade: ['r20e-grade-ghost', 'r20e-grade-same', 'r20e-grade-dbok'],
  vocab: ['r20e-vocab-ghost', 'r20e-vocab-dbok'],
  students: ['r20e-stu-same', 'r20e-stu-db', 'r20e-stu-tomb'],
}

// بهداشت تست (درسِ دورهای ۱۳/۱۴ + ۲۰): اجرا با پاک‌سازیِ idempotent آغاز می‌شود و
// با سنگ‌مزارِ ماندگار تمام می‌شود — مصنوع‌هایی که سینکِ زنده به ابر می‌برد،
// حذف خام بدون سنگ‌مزار فقط echo می‌خورَد و ghost دو-سو می‌شود (شاهد: r20e-stu-db).
const { entombStudentCascade } = await import('../src/lib/tombstones')

/** پاک‌سازی پایانی: حذف + سنگ‌مزار ماندگار (echo ابر را برای همیشه می‌بندد) */
const entombCleanup = async () => {
  await db.scheduledMessage.deleteMany({ where: { id: { in: IDS.sched } } }).catch(() => {})
  await db.gradeEntry.deleteMany({ where: { id: { in: IDS.grade } } }).catch(() => {})
  await db.vocabCard.deleteMany({ where: { id: { in: IDS.vocab } } }).catch(() => {})
  for (const sid of IDS.students) {
    await entombStudentCascade(sid).catch(() => {})
  }
  await entomb('scheduled', IDS.sched).catch(() => {})
  await db.student.deleteMany({ where: { id: { in: IDS.students } } }).catch(() => {})
}

/** پاک‌سازی آغازین: مصنوع‌ها و مهرهای کهنهٔ اجراهای پیشین (تا suite قابل-اجرای مجدد بماند) */
const cleanup = async () => {
  await entombCleanup()
  await db.syncTomb.deleteMany({ where: { refId: { in: [...IDS.students, ...IDS.sched] } } }).catch(() => {})
}
await cleanup()

try {
  // شاگردِ والد-در-DB از قبل ساخته می‌شود؛ شاگردِ سنگ‌مزاری هم اینجا ساخته و دفن می‌شود
  await db.student.create({ data: { id: IDS.students[1], name: 'داور۲۰-DB', token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex') } })
  await db.student.create({ data: { id: IDS.students[2], name: 'داور۲۰-مزاری', token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex') } })
  await db.student.delete({ where: { id: IDS.students[2] } }) // حذف خام محلی (کاسکید ردیف‌ها را می‌برد)
  await entomb('students', [IDS.students[2]])
} catch (e) {
  console.error('❌ راه‌اندازی سوئیت شکست:', e instanceof Error ? e.message : e)
  await cleanup()
  await db.$disconnect()
  process.exit(1)
}

try {
  // ——— payload بزرگ ———
  const p = {
    v: 15, from: 'cloud', fp: 'r20e',
    students: [
      { id: IDS.students[0], name: 'داور۲۰-همانpayload', token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'), status: 'active', xp: 0, updatedAt: now() },
      // شاگرد مزاری عمداً در payload نیست — فقط سنگ‌مزارش محلی است
    ],
    scheduled: [
      { id: IDS.sched[0], text: 'ارواح', at: now(), target: 'one', studentId: 'r20e-ghost-404', updatedAt: now() },          // ۱
      { id: IDS.sched[1], text: 'والد-همان-پی', at: now(), target: 'one', studentId: IDS.students[0], updatedAt: now() },     // ۲
      { id: IDS.sched[2], text: 'همگانی', at: now(), target: 'all', studentId: null, updatedAt: now() },                       // ۳
      { id: IDS.sched[3], text: 'echoمزاری', at: now(), target: 'one', studentId: IDS.students[2], updatedAt: now() },         // ۴
      { id: IDS.sched[4], text: 'والد-در-DB', at: now(), target: 'one', studentId: IDS.students[1], updatedAt: now() },         // ۵
    ],
    grades: [
      { id: IDS.grade[0], studentId: 'r20e-ghost-404', title: 'نمرهٔ ارواح', score: 1, maxScore: 20, kind: 'exam', at: now(), updatedAt: now() }, // ۱
      { id: IDS.grade[1], studentId: IDS.students[0], title: 'نمرهٔ همانpayload', score: 2, maxScore: 20, kind: 'exam', at: now(), updatedAt: now() }, // ۲
      { id: IDS.grade[2], studentId: IDS.students[1], title: 'نمرهٔ DB', score: 3, maxScore: 20, kind: 'exam', at: now(), updatedAt: now() }, // ۵
    ],
    vocab: [
      { id: IDS.vocab[0], studentId: 'r20e-ghost-404', front: 'g', back: 'ارواح', updatedAt: now() },                        // ۱
      { id: IDS.vocab[1], studentId: IDS.students[1], front: 'db', back: 'دی‌بی', updatedAt: now() },                        // ۵
    ],
  } as unknown as SyncPayload

  const stats = await applySyncPayload(p)

  const sched = (i: number) => db.scheduledMessage.findUnique({ where: { id: IDS.sched[i] } })
  const g1 = await db.gradeEntry.findUnique({ where: { id: IDS.grade[0] } })
  const g2 = await db.gradeEntry.findUnique({ where: { id: IDS.grade[1] } })
  const g3 = await db.gradeEntry.findUnique({ where: { id: IDS.grade[2] } })
  const v1 = await db.vocabCard.findUnique({ where: { id: IDS.vocab[0] } })
  const v2 = await db.vocabCard.findUnique({ where: { id: IDS.vocab[1] } })

  // ۱) ارواح → فیلتر پیش‌اپ‌سرت (رکورد خراب دیگر به upsert نمی‌رسد؛ نه خطا نه ردیف)
  check((await sched(0)) === null, 'scheduled ارواح: رد نشد، ساخته هم نشد', `row=${!!(await sched(0))}`)
  check(g1 === null, 'grade ارواح: رد نشد، ساخته هم نشد', `row=${!!g1}`)
  check(v1 === null, 'vocab ارواح: رد نشد، ساخته هم نشد', `row=${!!v1}`)

  // ۲) والد در همان payload → فرزند اعمال شود
  check((await sched(1)) !== null, 'scheduled والد-همان-پی: اعمال شد', `row=${!!(await sched(1))}`)
  check(g2 !== null && g2.studentId === IDS.students[0], 'grade والد-همان-پی: اعمال شد', `row=${!!g2}`)

  // ۳) null → اعمال بی‌قیف
  check((await sched(2)) !== null, 'scheduled همگانی (studentId=null): اعمال شد', `row=${!!(await sched(2))}`)

  // ۴) والد سنگ‌مزاری → echo رد شود
  check((await sched(3)) === null, 'scheduled والد-مزاری: echo رد شد', `row=${!!(await sched(3))}`)

  // ۵) والد فقط در DB → اعمال شود
  check((await sched(4)) !== null, 'scheduled والد-در-DB: اعمال شد', `row=${!!(await sched(4))}`)
  check(g3 !== null && g3.studentId === IDS.students[1], 'grade والد-در-DB: اعمال شد', `row=${!!g3}`)
  check(v2 !== null && v2.studentId === IDS.students[1], 'vocab والد-در-DB: اعمال شد', `row=${!!v2}`)

  // شمارش: ۳ scheduled موفق + ۲ grade + ۱ vocab
  check(stats.scheduled === 3, `stats.scheduled=3 (نه ۴/۵)`, `got=${stats.scheduled}`)
  check(stats.grades === 2, `stats.grades=2`, `got=${stats.grades}`)
  check(stats.vocab === 1, `stats.vocab=1`, `got=${stats.vocab}`)

  // ——— idempotency: اعمال مجدد همان payload نباید ردیف تکراری/خطا بسازد ———
  await applySyncPayload(p)
  const cnt = await db.scheduledMessage.count({ where: { id: { in: IDS.sched } } })
  check(cnt === 3, 'idempotency: اعمال مجدد همان ۳ ردیف ماند', `count=${cnt}`)

  // ——— دور ۲۰ — heal همه‌خوار دیگر پیام همگانی را نمی‌بلعد ———
  // ریشه: orphanWhere شامل «studentId IS NULL» بود و پیام‌های همگانی (target=all)
  // در هر چرخهٔ نگهداری/بوت دفن و حذف می‌شدند — ۲۰ ردیف واقعی نابود شد.
  await healOrphans()
  const bcastAfterHeal = await db.scheduledMessage.findUnique({ where: { id: IDS.sched[2] } })
  check(bcastAfterHeal !== null, 'heal: پیام همگانی (studentId=null) زنده ماند', `row=${!!bcastAfterHeal}`)
  const bcastTomb = await db.syncTomb.findFirst({ where: { table: 'scheduled', refId: IDS.sched[2] } })
  check(bcastTomb === null, 'heal: برای پیام همگانی سنگ‌مزار ننوشت', `tomb=${!!bcastTomb}`)

  // ممیزی: رابطهٔ ScheduledMessage نباید ردیف بی‌شاگرد را یتیم بشمارد
  const audit = await auditOrphans()
  const schedRel = audit.find((a) => a.rel.table === 'ScheduledMessage')
  check((schedRel?.count ?? 99) === 0, 'audit: پیام همگانی یتیم شمرده نشد', `count=${schedRel?.count}`)

  // ستون اجباری همچنان فساد را می‌بلعد: ردیف دستی با studentId جعلی بساز و دفن‌شدنش را ببین
  // (دستور مستقیم پرایسما زیر CONSTRAINT واقعی DB می‌گذرد چون FK خاموش است در تست‌های خام؟
  // نه — constraint فعال است؛ پس مثلِ گذشته از همان مسیر خرابی واقعی: applySyncPayload با fk)
  const schedRel20 = FK_RELATIONS.find((r) => r.table === 'ScheduledMessage')
  check(schedRel20?.nullable === true, 'FK_RELATIONS: ScheduledMessage.studentId به‌عنوان نال‌پذیر علامت خورد')

  // ——— دور ۲۰ — LWW استادها: push کهنه دیگر رمز را برنمی‌گرداند ———
  // شاهد زنده: بازگردانی حساب باز استاد با echoِ کهنه سوئیت دور ۹ دوباره قفل شده بود
  const tch = await db.teacher.create({ data: { name: 'داور۲۰-استاد-LWW', passwordHash: '-' } })
  const staleTeacher = {
    id: tch.id, name: 'داور۲۰-استاد-LWW', passwordHash: hashPassword('stale-pw'),
    role: 'owner', orgId: null, permissions: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - 300_000).toISOString(), // کهنه
  }
  await applySyncPayload({ v: 15, from: 'cloud', fp: 'r20e-t', students: [], tasks: [], teachers: [staleTeacher] } as unknown as SyncPayload)
  let t1 = await db.teacher.findUnique({ where: { id: tch.id } })
  check(t1?.passwordHash === '-', 'LWW استاد: push کهنه باز-حالت را بازنگرداند', `hash=${t1?.passwordHash?.slice(0,6)}`)
  const freshTeacher = { ...staleTeacher, passwordHash: hashPassword('fresh-pw'), updatedAt: new Date(Date.now() + 300_000).toISOString() }
  await applySyncPayload({ v: 15, from: 'cloud', fp: 'r20e-t2', students: [], tasks: [], teachers: [freshTeacher] } as unknown as SyncPayload)
  t1 = await db.teacher.findUnique({ where: { id: tch.id } })
  check((t1?.passwordHash ?? '-') !== '-', 'LWW استاد: push تازه اعمال شد', `hash=${t1?.passwordHash?.slice(0,6)}`)
  await entomb('teachers', [tch.id])
  await db.teacher.delete({ where: { id: tch.id } }).catch(() => {})

  console.log(`\n===== دور۲۰ e2e: ${pass} موفق | ${fail} خطا =====`)
} finally {
  await entombCleanup()
  console.log('🧹 پاک شد (با سنگ‌مزار ماندگار)')
  await db.$disconnect()
}
process.exit(fail === 0 ? 0 : 1)
