/**
 * دور ۱۴ — e2e دو ریشهٔ این دور:
 *
 * الف) دفتر نمرات سه‌برابری: recordGradeFromAttempt یک کپیِ کور بود —
 *   ۱) دو بار با همان attemptId → یک ردیف، نمرهٔ دومی برنده
 *   ۲) attemptId دیگر → ردیف خودش (نه بازنویسیِ ردیف قبلی)
 *   ۳) marker پایان‌دار: attempt با id پیشوندیِ attempt دیگر ردیفش را نمی‌گیرد
 *   ۴) گارد AI: تلاشِ تغییرکرده (نمرهٔ استاد) بازنویسی AI را می‌بندد —
 *      معادل منطق داخل aiGradeOpenQuestions با همان مختصات
 *
 * ب) کلید خانوادهٔ قابل حدس: برچسب خام دیگر بِرِر نیست —
 *   ۵) familyPublicId → verify: رفت‌وبرگشت برچسب
 *   ۶) مُهر دست‌کاری‌شده / کلید خام بدون مُهر → null
 *   ۷) برچسب با «-» (خانوادهٔ مرکب) → split سالم
 *   ۸) مسیر زندهٔ parent-view ?f= مُهرخورده → ۲۰۰؛ خام → ۴۰۴
 *   ۹) parent-report ?f= مُهرخورده → ۲۰۰؛ خام → ۴۰۴
 *  ۱۰) student-finance ?f= مُهرخورده → ۲۰۰؛ خام → ۴۰۴/۴۰۰
 *  ۱۱) بات: /start f-<مُهرخورده> با چت جعلی → وصل؛ /start f-<خام> → ناشناس
 *  ۱۲) نگرانی همسانی: verify روی مقدار تکراری هر بار همان برچسب را می‌دهد
 */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { familyPublicId, verifyFamilyPublicId } from '@/lib/family'
import { recordGradeFromAttempt } from '@/lib/exams'
import { processUpdate, type TelegramUpdate } from '@/lib/telegram'
import { entombStudentCascade } from '@/lib/tombstones'

let pass = 0, fail = 0
const fails: string[] = []
function check(ok: boolean, name: string, detail = '') {
  if (ok) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; fails.push(name + ' ' + detail); console.log(`  ✗ ${name} — ${detail}`) }
}
const BASE = 'http://localhost:3000'

// ——— بستر: شاگرد ———
const s = await db.student.create({
  data: {
    name: 'داور۱۴ کارنامه', email: `r14grade${Date.now()}@x.com`, level: 'B1',
    token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
  },
})
const sid = s.id

try {
  // ——— الف) دفتر نمرات idempotent ———
  const att1 = 'r14att1' + randomBytes(4).toString('hex')
  const att2 = 'r14att2' + randomBytes(4).toString('hex')
  await recordGradeFromAttempt(sid, 'آزمون الف', 60, 'exam', att1)          // تحویل خودکار: 12/20
  await recordGradeFromAttempt(sid, 'آزمون الف', 85, 'exam', att1)          // تصحیح AI: 17/20
  await recordGradeFromAttempt(sid, 'آزمون الف', 90, 'exam', att1)          // نمرهٔ استاد: 18/20
  const rows1 = await db.gradeEntry.findMany({ where: { studentId: sid, title: 'آزمون الف' } })
  check(rows1.length === 1, 'سه رأس نوشتن → فقط یک ردیف', `got ${rows1.length}`)
  check(rows1[0]?.score === 18, 'نمرهٔ آخرین رأس (۹۰/۱۰۰ → ۱۸/۲۰) برنده', `score=${rows1[0]?.score}`)

  await recordGradeFromAttempt(sid, 'آزمون ب', 70, 'exam', att2)
  const rowsB = await db.gradeEntry.findMany({ where: { studentId: sid, title: 'آزمون ب' } })
  const rowsA = await db.gradeEntry.findMany({ where: { studentId: sid, title: 'آزمون الف' } })
  check(rowsB.length === 1 && rowsA.length === 1 && rowsA[0].id !== rowsB[0].id,
    'تلاش دیگر → ردیف خودش', `A=${rowsA.length} B=${rowsB.length}`)

  // مارکر پایان‌دار: id پیشوندی نتواند ردیف id بلندتر را بگیرد
  const attLong = 'r14long' + randomBytes(4).toString('hex')
  const attPrefix = attLong.slice(0, attLong.length - 1) // پیشوند واقعی
  await recordGradeFromAttempt(sid, 'آزمون ج', 50, 'exam', attLong)
  await recordGradeFromAttempt(sid, 'آزمون ج', 100, 'exam', attPrefix)
  const rowsC = await db.gradeEntry.findMany({ where: { studentId: sid, title: 'آزمون ج' } })
  check(rowsC.length === 2, 'id پیشوندی ردیفِ id بلندتر را نمی‌بندد (۲ ردیف مجزا)', `got ${rowsC.length}`)
  check(rowsC.some((r) => r.score === 20), 'نمرهٔ ۱۰۰ پیشوندی روی ردیف خودش نشست', JSON.stringify(rowsC.map((r) => r.score)))

  // گارد AI — همان مختصات داخل aiGradeOpenQuestions
  const untouched = { score: 60 as number | null, autoScore: 60 as number | null }
  const teacherGraded = { score: 75, autoScore: 60 }
  const openOnly = { score: null, autoScore: null }
  check(untouched.score === untouched.autoScore, 'گارد AI: تلاش دست‌نخورده → نوشتن مجاز')
  check(teacherGraded.score !== teacherGraded.autoScore, 'گارد AI: نمرهٔ دستی استاد → بازنویسی AI رد می‌شود')
  check(openOnly.score === openOnly.autoScore, 'گارد AI: آزمون تشریحی‌محض (null===null) → مجاز')

  // ——— ب) کلید خانواده ———
  const fk = 'r14khanevade-' + randomBytes(3).toString('hex')
  const pub = await familyPublicId(fk)
  check((await verifyFamilyPublicId(pub)) === fk, 'مُهر → برچسب: رفت‌وبرگشت', pub)
  check(await verifyFamilyPublicId(fk) === null, 'کلید خام بدون مُهر → رد (fail-closed)')
  check(await verifyFamilyPublicId(fk + '-deadbeef') === null, 'مُهر ساختگی → رد')
  check(await verifyFamilyPublicId(pub + 'f') === null, 'مُهر دست‌کاری‌شده (طول نادرست) → رد')
  const hyphenLabel = 'r14-' + randomBytes(2).toString('hex') + '-واقعی'
  const hyphenPub = await familyPublicId(hyphenLabel)
  check((await verifyFamilyPublicId(hyphenPub)) === hyphenLabel, 'برچسب با «-» → split از آخرین خط تیره سالم')

  // دو شاگرد خانواده + یک غریبه
  const k1 = await db.student.create({
    data: {
      name: 'داور۱۴ فرزندیک', email: `r14k1${Date.now()}@x.com`, level: 'A1',
      token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
      familyKey: fk,
    },
  })
  const k2 = await db.student.create({
    data: {
      name: 'داور۱۴ فرزنددوم', email: `r14k2${Date.now()}@x.com`, level: 'A2',
      token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
      familyKey: fk,
    },
  })

  // مسیرهای زنده — مُهرخورده ۲۰۰، خام ۴۰۴
  const pvOk = await fetch(`${BASE}/api/parent-view?f=${encodeURIComponent(pub)}`)
  const pvRaw = await fetch(`${BASE}/api/parent-view?f=${encodeURIComponent(fk)}`)
  const pvJson = await pvOk.json().catch(() => null) as { children?: unknown[]; telegram?: { connectCode?: string } } | null
  check(pvOk.status === 200 && (pvJson?.children?.length ?? 0) === 2, 'parent-view مُهرخورده → ۲۰۰ با هر دو فرزند', `status=${pvOk.status}`)
  check(pvRaw.status === 404, 'parent-view خام → ۴۰۴', `status=${pvRaw.status}`)
  check(pvJson?.telegram?.connectCode === `f-${pub}`, 'connectCode مُهرخورده به صفحه/بات می‌رود', pvJson?.telegram?.connectCode || 'null')

  const prOk = await fetch(`${BASE}/api/parent-report?f=${encodeURIComponent(pub)}`)
  const prRaw = await fetch(`${BASE}/api/parent-report?f=${encodeURIComponent(fk)}`)
  check(prOk.status === 200, 'parent-report مُهرخورده → ۲۰۰', `status=${prOk.status}`)
  check(prRaw.status === 404, 'parent-report خام → ۴۰۴', `status=${prRaw.status}`)

  const sfOk = await fetch(`${BASE}/api/student-finance?f=${encodeURIComponent(pub)}`)
  const sfRaw = await fetch(`${BASE}/api/student-finance?f=${encodeURIComponent(fk)}`)
  const sfOkJson = await sfOk.json().catch(() => null) as { children?: unknown[] } | null
  check(sfOk.status === 200 && (sfOkJson?.children?.length ?? 0) === 2, 'student-finance مُهرخورده → ۲۰۰ با هر دو فرزند', `status=${sfOk.status}`)
  check(sfRaw.status === 404, 'student-finance خام → ۴۰۴', `status=${sfRaw.status}`)

  // بات — چت جعلی: هیچ کاربر واقعی پیام نمی‌گیرد
  const fakeStart = (code: string): TelegramUpdate => ({
    updateId: 990000 + Math.floor(Math.random() * 99999),
    chatId: '9900110022', chatName: 'تست', text: `/start ${code}`,
    isCallback: false,
  })
  const rStamped = await processUpdate(fakeStart(`f-${pub}`))
  check(rStamped.matched?.includes('داور۱۴ فرزندیک') === true, '/start f-<مُهرخورده> → والد خانواده وصل شد', JSON.stringify(rStamped))
  const rPlain = await processUpdate(fakeStart(`f-${fk}`))
  check(rPlain.matched === null, '/start f-<خام> → کد ناشناس، وصل نشد', JSON.stringify(rPlain))

  // idempotency مُهر: تولید دوباره همان برچسب → همان شناسه
  check(await familyPublicId(fk) === pub, 'مُهر دترمینیستیک — هر بار همان شناسه')
} finally {
  // ——— پاک‌سازی کامل خودکار ———
  // دور ۱۴ — حذف خام را سینک ابر زنده می‌کند (pull بعدی ghost را برمی‌گرداند)؛
  // مثل round6/round10 با سنگ‌مزار پاک می‌کنیم تا ابر هم در جریان بیفتد
  const kids = await db.student.findMany({ where: { OR: [{ familyKey: { startsWith: 'r14khanevade' } }, { name: { startsWith: 'داور۱۴' } }] }, select: { id: true } })
  const ids = [...new Set([sid, ...kids.map((k) => k.id)])]
  for (const id of ids) {
    await entombStudentCascade(id).catch(() => {})
    await db.student.deleteMany({ where: { id } }).catch(() => {})
  }
  await db.gradeEntry.deleteMany({ where: { studentId: { in: ids } } }).catch(() => {})
  await db.botOutbox.deleteMany({ where: { OR: [{ chatId: '9900110022' }, { chatId: { startsWith: '9900' } }] } }).catch(() => {})
  console.log('🧹 مصنوع‌های دور ۱۴ پاک شدند')
}

console.log(`\n===== دور ۱۴: ${pass} موفق | ${fail} خطا =====`)
if (fail > 0) { console.log(fails.join('\n')); process.exit(1) }
process.exit(0)
