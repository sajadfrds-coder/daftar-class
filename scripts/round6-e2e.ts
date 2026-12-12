/**
 * دور ۶ — e2e تعارض‌های سینک و اتمیک آزمون
 *
 * الف) شکستن تساوی مُهر با محتوا (convergence):
 *   ۱) echo با محتوای یکسان → بدون بازنویسی (stale) — داده دست‌نخورده
 *   ۲) دو محتوای متفاوت با مُهر مساوی → برندهٔ قطعیِ hash — مستقل از ترتیب
 *   ۳) اعمال معکوس → همان برنده (order-independence)
 * ب) جبران کجی ساعت: مُهر ۳۰ ثانیه جلوتر با offset=30s → tie می‌شود نه «تازه‌تر»
 * ج) اتمیک تحویل آزمون: دو POST همزمان → فقط یکی 200، فقط یک نمره
 */
import { randomBytes, createHash } from 'crypto'
import { db } from '@/lib/db'
import { applySyncPayload, type SyncPayload } from '@/lib/sync'
import { entombStudentCascade } from '@/lib/tombstones'

let pass = 0, fail = 0
const fails: string[] = []
function check(ok: boolean, name: string, detail = '') {
  if (ok) { pass++; console.log(`✅ ${name}`) }
  else { fail++; fails.push(name + ' ' + detail); console.log(`❌ ${name} — ${detail}`) }
}

const BASE = 'http://localhost:3000'

// مهرِ محتوایی — آینهٔ rowHash در sync.ts (تاریخ→ISO + sha1)
const rowHash = (row: Record<string, unknown>): string =>
  createHash('sha1')
    .update(JSON.stringify(row, (_k, v) => (v instanceof Date ? v.toISOString() : v)) ?? '')
    .digest('hex')

const j = (v: unknown) => JSON.parse(JSON.stringify(v))

// ——— بستر: شاگرد + تکلیف ———
const FAKE_CHAT = '9900880066'
const s = await db.student.create({
  data: {
    name: 'داور۶ تعارض', email: `r6conflict${Date.now()}@x.com`, level: 'B1',
    token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
    telegramChatId: FAKE_CHAT,
  },
})
const t = await db.task.create({
  data: {
    studentId: s.id, title: 'نسخهٔ آ', dueDate: new Date(Date.now() + 86_400_000),
    items: { create: [{ text: 'آیتم', order: 0 }] },
  },
})
console.log(`— شاگرد ${s.id.slice(0, 8)} / تکلیف ${t.id.slice(0, 8)} —`)

const mkPayload = (taskRow: Record<string, unknown>): SyncPayload => ({
  v: 15, from: 'test', fp: 'test-fp', tasks: [taskRow],
})

try {
  const local = (await db.task.findUnique({ where: { id: t.id } }))!
  const localJson = j(local) // نسخهٔ سریال مثل payload ابری

  // ============ ۱) echo با محتوای یکسان → stale ============
  {
    const st = await applySyncPayload(mkPayload(localJson))
    const after = await db.task.findUnique({ where: { id: t.id } })
    check((st.tasks ?? 0) === 0, 'echo یکسان: tasks=0 در استت', JSON.stringify(st))
    check(after?.title === 'نسخهٔ آ' && after.updatedAt.getTime() === local.updatedAt.getTime(), 'echo یکسان: مُهر و محتوا دست‌نخورده')
  }

  // ============ ۲) محتوای متفاوت با مُهر مساوی → برندهٔ hash ============
  const rowB = { ...localJson, title: 'نسخهٔ ب' }
  const hA = rowHash(localJson)
  const hB = rowHash(rowB)
  const winnerTitle = hB > hA ? 'نسخهٔ ب' : 'نسخهٔ آ'
  {
    const st = await applySyncPayload(mkPayload(rowB))
    const after = await db.task.findUnique({ where: { id: t.id } })
    check((st.tasks ?? 0) === (hB > hA ? 1 : 0), 'تعارض مُهر مساوی: فقط برنده اعمال شد', JSON.stringify(st))
    check(after?.title === winnerTitle, `تعارض مُهر مساوی: برندهٔ hash (${winnerTitle})`, after?.title ?? 'null')
  }

  // ============ ۳) ترتیب معکوس → همان برنده (order-independence) ============
  {
    // نسخهٔ بازنده را دوباره می‌فرستیم — نباید برنده را بیرون کند
    const loserRow = winnerTitle === 'نسخهٔ ب' ? localJson : rowB
    const winnerRow = winnerTitle === 'نسخهٔ ب' ? rowB : localJson
    const st1 = await applySyncPayload(mkPayload(loserRow))
    const after1 = await db.task.findUnique({ where: { id: t.id } })
    check(after1?.title === winnerTitle, 'بازنده دوباره: برنده عوض نشد', after1?.title ?? 'null')
    const st2 = await applySyncPayload(mkPayload(winnerRow))
    const after2 = await db.task.findUnique({ where: { id: t.id } })
    check(after2?.title === winnerTitle, 'برنده دوباره: همان ماند', after2?.title ?? 'null')
  }

  // ============ ۴) جبران کجی ساعت: ۳۰ ثانیه جلوتر + offset=30s → tie ============
  {
    // محتوای «ج» با مُهرِ ۳۰ ثانیهٔ جلوتر — ساعت همتا ۳۰ ثانیه جلوست
    // واقعِ فیزیکیِ نوشتن = همین حالاست؛ پس نباید فقط به‌خاطر ساعت، تازه‌تر دیده شود
    const skewMs = 30_000
    const rowSkew = { ...localJson, title: 'نسخهٔ ج', updatedAt: new Date(local.updatedAt.getTime() + skewMs).toISOString() }
    // (۴-الف) بدون جبران → مُهر جلوتر می‌برد (رفتار قدیم)
    const stNoComp = await applySyncPayload(mkPayload(rowSkew))
    const afterNo = await db.task.findUnique({ where: { id: t.id } })
    check(afterNo?.title === 'نسخهٔ ج', 'بدون جبران: ساعتِ جلوتر برد (رفتار قدیم)', afterNo?.title ?? 'null')
    // بازگرداندن به حالت قبل برای تست جبران
    await db.task.update({ where: { id: t.id }, data: { title: winnerTitle, updatedAt: local.updatedAt } })
    // (۴-ب) با جبران → مُهر مؤثر برابر می‌شود → tie → hash تصمیم می‌گیرد
    const hJ = rowHash(rowSkew)
    const hW = rowHash(j(await db.task.findUnique({ where: { id: t.id } })))
    const stComp = await applySyncPayload(mkPayload(rowSkew), { peerOffsetMs: skewMs })
    const afterComp = await db.task.findUnique({ where: { id: t.id } })
    const expectedTieWinner = hJ > hW ? 'نسخهٔ ج' : winnerTitle
    check(afterComp?.title === expectedTieWinner, 'با جبران: تساوی → hash برندهٔ قطعی', `${afterComp?.title} (انتظار: ${expectedTieWinner})`)
  }

  // ============ ۵) اتمیک تحویل آزمون: دو POST همزمان ============
  {
    const q1 = await db.question.create({
      data: {
        text: '۲+۲؟', type: 'mc', options: JSON.stringify(['۳', '۴', '۵']),
        answer: '۴', level: 'A1',
      },
    })
    const ex = await db.exam.create({
      data: { title: 'آزمون دور۶', status: 'open', kind: 'quiz', questionIds: JSON.stringify([q1.id]), durationMin: 1, token: randomBytes(8).toString('hex') },
    })
    const att = await db.examAttempt.create({
      data: { examId: ex.id, studentId: s.id, startedAt: new Date() },
    })
    const body = JSON.stringify({ s: s.token, attemptId: att.id, answers: { [q1.id]: '۴' } })
    // دو POST همزمان — شبیه دابل‌کلیک یا دستی+اتو
    const [r1, r2] = await Promise.all([
      fetch(`${BASE}/api/exams/take`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }),
      fetch(`${BASE}/api/exams/take`, { method: 'POST', headers: { 'content-type': 'application/json' }, body }),
    ])
    const codes = [r1.status, r2.status].sort()
    check(
      codes[0] === 200 && codes[1] === 400,
      'دو POST همزمان: یکی ۲۰۰ یکی ۴۰۰ (اتمیک)', `codes=${JSON.stringify(codes)}`
    )
    const grades = await db.gradeEntry.count({ where: { studentId: s.id, title: 'آزمون دور۶' } })
    check(grades === 1, 'فقط یک نمره ثبت شد', `grades=${grades}`)
    const fin = await db.examAttempt.findUnique({ where: { id: att.id } })
    check(fin?.autoScore != null, 'نمرهٔ برندهٔ واقعی نوشته شد', String(fin?.autoScore))
    // پاک‌سازی آزمون
    await db.gradeEntry.deleteMany({ where: { studentId: s.id, title: 'آزمون دور۶' } })
    await db.examAttempt.deleteMany({ where: { examId: ex.id } })
    await db.exam.delete({ where: { id: ex.id } })
    await db.question.delete({ where: { id: q1.id } })
    // دور ۱۳ — صف اعلان هم پاک شود: قبلاً ردیف‌های «آزمون دور۶ تحویل شد» به
    // چت واقعی استاد می‌ماند و سرور ۵ دقیقه بعد واقعاً تحویلش می‌کرد
    // (۶ اسپم در ۲۰۲۶-۱۲-۱۲). گارد sendCore هم اکنون جلوی ارسال را می‌گیرد؛
    // این پاک‌سازی لایهٔ دوم است.
    await db.botOutbox.deleteMany({ where: { OR: [{ html: { contains: 'دور۶' } }, { caption: { contains: 'دور۶' } }] } })
  }

  console.log(`\n===== دور ۶: ${pass} موفق | ${fail} خطا =====`)
  if (fails.length) fails.forEach((f) => console.log('  ✗ ' + f.slice(0, 140)))
} finally {
  try {
    // دور ۱۳ — اگر سوئیت وسط راه بیفتد، ردیف‌های صفِ تستی جا نمانند
    await db.botOutbox.deleteMany({ where: { OR: [{ html: { contains: 'دور۶' } }, { caption: { contains: 'دور۶' } }] } }).catch(() => {})
    await entombStudentCascade(s.id)
    await db.student.delete({ where: { id: s.id } })
    console.log('🧹 پاک‌سازی شد')
  } catch (e) { console.log('🧹', (e as Error).message.slice(0, 80)) }
  await db.$disconnect()
}
process.exit(fail === 0 ? 0 : 1)
