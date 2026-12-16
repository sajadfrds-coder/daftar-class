/**
 * Acceptance test — AUDIT-ROADMAP مرحلهٔ ۲ (پرداخت پکیج بدون paidAt)
 * معیار پذیرش: «فروش پکیج → بدهی همان لحظه صفر، درآمد ماه درست»
 * اجرا: DATABASE_URL باید به یک فایلِ تستیِ از-پیش-ساخته اشاره کند:
 *   DATABASE_URL="file:/tmp/finance-test.db" bun scripts/test_finance_stage2.ts
 */
import { PrismaClient } from '@prisma/client'
import { studentFinance } from '../src/lib/finance'

const db = new PrismaClient({ log: ['error'] })
let failed = 0
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) {
    failed++
    console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`)
  } else {
    console.log(`ok   ${name}`)
  }
}

async function main() {
  const teacher = await db.teacher.create({
    data: { name: 't-stage2-' + Date.now(), passwordHash: 'x' },
  })
  const student = await db.student.create({
    data: {
      name: 'سینا تست',
      token: 'tok-stage2-' + Date.now(),
      teacherId: teacher.id,
      hourlyRate: 100000,
      billingStart: new Date('2026-01-01T00:00:00Z'),
    },
  })
  const sessionA = await db.session.create({
    data: { studentId: student.id, date: new Date('2026-12-14T10:00:00Z'), durationMin: 60, topics: 'پوشش‌شده با پکیج', status: 'held', billable: true },
  })
  const sessionB = await db.session.create({
    data: { studentId: student.id, date: new Date('2026-12-15T10:00:00Z'), durationMin: 60, topics: 'ساعتیِ اضافه', status: 'held', billable: true },
  })

  // ——— حالت الف: باگِ قدیمی — پرداخت تأییدشدهٔ پکیج بدون paidAt ———
  // جلسهٔ A از پولِ پکیج پوشش می‌شود؛ جلسهٔ B ساعتی است — و پولِ ۸۰۰هزار تومانیِ
  // پرداخت‌شده به‌خاطر paidAt خالی در دفتر پنهان است → بدهیِ غلطِ ۱۰۰هزار نمایش داده می‌شود.
  const pkg = await db.package.create({
    data: { studentId: student.id, teacherId: teacher.id, title: 'بستهٔ ۴ جلسه‌ای', sessionsCount: 4, price: 800000, usedSessionIds: JSON.stringify([sessionA.id]) },
  })
  const badPayment = await db.payment.create({
    data: { studentId: student.id, teacherId: teacher.id, amount: 800000, kind: 'tuition', status: 'approved', paidAt: null, note: 'خرید بستهٔ ۴ جلسه‌ای' },
  })
  const before = await studentFinance(student.id)
  eq('bug reproduced: package payment invisible', [before?.paid, before?.debt, before?.packageCovered], [0, 100000, 1])

  // ——— backfill همان مهاجرتِ db.ts ———
  const updated = await db.$executeRawUnsafe(
    "UPDATE `Payment` SET `paidAt` = `createdAt` WHERE `status` = 'approved' AND `paidAt` IS NULL"
  )
  eq('backfill touched exactly the buggy row(s)', updated, 1)
  const after = await studentFinance(student.id)
  // بدهیِ واقعی: ۱۰۰هزار خرج − ۸۰۰هزار پیش‌پرداختِ حالا-قابل‌مشاهده = منفی (اعتبار)
  eq('acceptance: payment counted after backfill', [after?.paid, after?.packageCovered, after?.debt], [800000, 1, -700000])

  // ——— حالت ب: کدِ جدید — فروش پکیج → paidAt همان لحظه → پولِ همان لحظه در دفتر ———
  await db.package.create({
    data: { studentId: student.id, teacherId: teacher.id, title: 'بستهٔ دوم', sessionsCount: 2, price: 400000 },
  })
  const newPayment = await db.payment.create({
    data: { studentId: student.id, teacherId: teacher.id, amount: 400000, kind: 'tuition', status: 'approved', paidAt: new Date(), note: 'خرید بستهٔ دوم' },
  })
  const fin = await studentFinance(student.id)
  eq('acceptance: new sale counts immediately', [fin?.paid, fin?.debt], [1200000, -1100000])
  eq('month income includes both package payments', (await db.payment.aggregate({
    where: { studentId: student.id, status: 'approved', paidAt: { gte: new Date('2026-12-01T00:00:00Z') } },
    _sum: { amount: true },
  }))._sum.amount, 1200000)

  // ——— cleanup ———
  await db.payment.deleteMany({ where: { id: { in: [badPayment.id, newPayment.id] } } })
  await db.package.deleteMany({ where: { studentId: student.id } })
  await db.session.deleteMany({ where: { id: { in: [sessionA.id, sessionB.id] } } })
  await db.student.delete({ where: { id: student.id } })
  await db.teacher.delete({ where: { id: teacher.id } })
}

main()
  .catch((e) => {
    console.error('TEST ERROR', e)
    process.exitCode = 2
  })
  .finally(async () => {
    await db.$disconnect()
    if (failed > 0) process.exitCode = 1
  })
