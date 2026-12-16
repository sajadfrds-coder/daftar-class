/**
 * تست مدل‌های مالی (Payment/Package/Expense) — فاز ۲ (مرحلهٔ ۲۰ نقشهٔ راه)
 *
 * اجرا:  bun scripts/test-finance.ts
 *
 * ایمنی: خودش دیتابیسِ آزمایشیِ موقتِ جداگانه می‌سازد (/tmp) و هرگز به
 * دیتابیس واقعی دست نمی‌زند — حتی اگر DATABASE_URL اشتباهی ست شده باشد،
 * این اسکریپت همیشه روی فایلِ خودش کار می‌کند.
 *
 * پوشش تست:
 *   • فرمت مبلغ (formatToman)
 *   • محاسبهٔ بدهی ساعتی + نرخ مؤثر با تخفیف
 *   • مصرف پکیج (syncPackages): تخصیص حریصانه، اتمام، انقضا، حفظِ پوششِ منقضی
 *   • شروع صورت‌حساب (billingStart): جلسهٔ پیش از شروع دفتر هزینه نمی‌سازد
 *   • یکپارچگی: حذفِ شاگردِ دارای پرداخت/بسته — Cascade واقعیِ FK (فاز ۲، ۱۷)
 *   • خلاصهٔ کلان (financeOverview): درآمد/هزینه/سود ماه شمسی
 */

import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const TEST_DB_FILE = '/tmp/daftar-finance-test.db'

// ★ قبل از هر importِ کدِ برنامه — مسیر دیتابیسِ تست قفل می‌شود
process.env.DATABASE_URL = 'file:' + TEST_DB_FILE

// سرکِ نویزِ بوتِ ensureSchema زیر bun (رِیسِ اولین raw-query با اتصالِ موتور)
const origError = console.error.bind(console)
console.error = (...args: unknown[]) => {
  const s = args.map(String).join(' ')
  if (/Engine is not yet connected|DDL failed|schema incomplete|دیتابیس سالم نیست/.test(s)) return
  origError(...args)
}

let passed = 0
let failed = 0
function assert(condition: boolean, name: string): void {
  if (condition) { console.log(`  ✅ ${name}`); passed++ }
  else { console.error(`  ❌ ${name}`); failed++ }
}

function daysAgo(n: number, hour = 17): Date {
  const d = new Date()
  d.setDate(d.getDate() - n)
  d.setHours(hour, 0, 0, 0)
  return d
}

async function main(): Promise<void> {
  // ساخت دیتابیسِ تست از صفر (اگر نبود) — اسکیمای پروژه
  if (!existsSync(TEST_DB_FILE)) {
    execSync('npx prisma db push --skip-generate', {
      env: { ...process.env, DATABASE_URL: 'file:' + TEST_DB_FILE },
      stdio: 'pipe',
    })
  }

  // importهای برنامه فقط «بعد از» ساخته‌شدن فایل دیتابیس (مسیرِ resolver db.ts)
  const { db } = await import('../src/lib/db')
  const { setDefaultRate, studentFinance, syncPackages, financeOverview, formatToman } =
    await import('../src/lib/finance')
  const { setSetting } = await import('../src/lib/settings')

  console.log('\n📋 پاک‌سازی دیتابیسِ تست')
  await db.payment.deleteMany()
  await db.package.deleteMany()
  await db.expense.deleteMany()
  await db.submission.deleteMany()
  await db.taskItem.deleteMany()
  await db.task.deleteMany()
  await db.session.deleteMany()
  await db.student.deleteMany()
  await db.setting.deleteMany()

  // شروع صورت‌حسابِ معلوم — همهٔ جلساتِ تست بعد از این تاریخ‌اند
  await setSetting('financeStartAt', '2026-01-01T00:00:00.000Z')
  await setDefaultRate(600000) // نرخ پیش‌فرض: ۶۰۰ هزار تومان در ساعت

  console.log('\n📋 formatToman')
  assert(formatToman(0) === '۰', 'صفر → «۰» فارسی')
  const fmt = formatToman(1500000)
  assert(fmt.includes('۵') && fmt.includes('۱'), `مبلغ با ارقام فارسی (${fmt})`)

  console.log('\n📋 بدهی ساعتی و پرداخت‌ها')
  const s1 = await db.student.create({ data: { name: 'شاگردِ بدهی', token: 'tok-f1'.padEnd(20, 'x') } })
  const ses1 = await db.session.create({ data: { studentId: s1.id, date: daysAgo(5), durationMin: 60, topics: 'آزمون', status: 'held', billable: true } })
  let f1 = await studentFinance(s1.id)
  assert(f1?.charges === 600000, `۶۰ دقیقه با نرخ ۶۰۰ هزار = ۶۰۰٬۰۰۰ (گرفته: ${f1?.charges})`)
  assert(f1?.debt === 600000, 'بدون پرداخت، بدهی کامل')
  await db.payment.create({ data: { studentId: s1.id, amount: 250000, status: 'approved', paidAt: new Date() } })
  await db.payment.create({ data: { studentId: s1.id, amount: 500000, status: 'pending', paidAt: new Date() } })
  await db.payment.create({ data: { studentId: s1.id, amount: 500000, status: 'rejected', paidAt: new Date() } })
  f1 = await studentFinance(s1.id)
  assert(f1?.paid === 250000, 'فقط پرداختِ تأییدشده شمرده می‌شود (pending/rejected نه)')
  assert(f1?.debt === 350000, `بدهی پس از پرداخت = ۳۵۰٬۰۰۰ (گرفته: ${f1?.debt})`)

  console.log('\n📋 نرخ مؤثر با تخفیف')
  const s2 = await db.student.create({
    data: { name: 'شاگردِ تخفیف‌دار', token: 'tok-f2'.padEnd(20, 'x'), hourlyRate: 400000, discountPercent: 25 },
  })
  await db.session.create({ data: { studentId: s2.id, date: daysAgo(3), durationMin: 45, topics: 'آزمون', status: 'held', billable: true } })
  const f2 = await studentFinance(s2.id)
  assert(f2?.rate === 300000, `۴۰۰ هزار با ۲۵٪ تخفیف = نرخ مؤثر ۳۰۰٬۰۰۰`)
  assert(f2?.charges === 225000, `۴۵ دقیقه × ۳۰۰ هزار = ۲۲۵٬۰۰۰ (گرفته: ${f2?.charges})`)

  console.log('\n📋 مصرف پکیج (syncPackages)')
  const s3 = await db.student.create({ data: { name: 'شاگردِ پکیجی', token: 'tok-f3'.padEnd(20, 'x') } })
  for (let i = 0; i < 3; i++) {
    await db.session.create({ data: { studentId: s3.id, date: daysAgo(20 - i * 2), durationMin: 60, topics: `جلسهٔ ${i + 1}`, status: 'held', billable: true } })
  }
  const pak3 = await db.package.create({ data: { studentId: s3.id, title: 'بستهٔ دو جلسه', sessionsCount: 2, price: 900000 } })
  await syncPackages()
  const pak3After = await db.package.findUnique({ where: { id: pak3.id } })
  assert(pak3After?.usedCount === 2, `پکیجِ ۲ جلسه‌ای از ۳ جلسه، ۲ جلسه می‌گیرد (گرفته: ${pak3After?.usedCount})`)
  assert(pak3After?.status === 'finished', 'پکیجِ پرشده → finished')
  const f3 = await studentFinance(s3.id)
  assert(f3?.packageCovered === 2, 'دو جلسه زیر پوشش پکیج')
  assert(f3?.charges === 600000, `جلسهٔ سوم ساعتی حساب می‌شود = ۶۰۰٬۰۰۰ (گرفته: ${f3?.charges})`)
  await db.payment.create({ data: { studentId: s3.id, amount: 900000, status: 'approved', paidAt: new Date(), note: 'پرداخت بسته' } })
  const f3b = await studentFinance(s3.id)
  assert(f3b?.debt === -300000, `اعتبارِ ۳۰۰ هزار (پولِ بسته − جلسهٔ ساعتی) (گرفته: ${f3b?.debt})`)

  console.log('\n📋 انقضای پکیج')
  const s4 = await db.student.create({ data: { name: 'شاگردِ پکیجِ منقضی', token: 'tok-f4'.padEnd(20, 'x') } })
  // دو جلسه «پیش» از انقضا و یک جلسه «بعد» از آن
  await db.session.create({ data: { studentId: s4.id, date: daysAgo(30), durationMin: 60, topics: 'پیش از انقضا ۱', status: 'held', billable: true } })
  await db.session.create({ data: { studentId: s4.id, date: daysAgo(28), durationMin: 60, topics: 'پیش از انقضا ۲', status: 'held', billable: true } })
  await db.session.create({ data: { studentId: s4.id, date: daysAgo(1), durationMin: 60, topics: 'بعد از انقضا', status: 'held', billable: true } })
  const pak4 = await db.package.create({
    data: { studentId: s4.id, title: 'بستهٔ منقضی', sessionsCount: 3, price: 1200000, expiresAt: daysAgo(10) },
  })
  await syncPackages()
  const pak4After = await db.package.findUnique({ where: { id: pak4.id } })
  assert(pak4After?.status === 'expired', 'پکیجِ گذشته از انقضا → expired')
  assert(pak4After?.usedCount === 2, `فقط جلساتِ پیش از انقضا پوشش می‌گیرند (گرفته: ${pak4After?.usedCount})`)
  const f4 = await studentFinance(s4.id)
  assert(f4?.packageCovered === 2, 'پوششِ پکیجِ منقضی در دفتر می‌ماند (پولش خرج شده)')
  assert(f4?.charges === 600000, `جلسهٔ بعد از انقضا ساعتی = ۶۰۰٬۰۰۰ (گرفته: ${f4?.charges})`)

  console.log('\n📋 شروع صورت‌حساب (billingStart)')
  const s5 = await db.student.create({
    data: { name: 'شاگردِ دفترِ نو', token: 'tok-f5'.padEnd(20, 'x'), billingStart: new Date(Date.now() + 7 * 24 * 3600_000) },
  })
  await db.session.create({ data: { studentId: s5.id, date: daysAgo(1), durationMin: 60, topics: 'پیش از شروع دفتر', status: 'held', billable: true } })
  const f5 = await studentFinance(s5.id)
  assert(f5?.billableCount === 0, 'جلسهٔ پیش از شروع صورت‌حساب هزینه نمی‌سازد')
  assert(f5?.charges === 0, 'بدهی صفر')

  console.log('\n📋 حذفِ آبشاری مالی (FK Cascade — فاز ۲، ۱۷)')
  const s6 = await db.student.create({ data: { name: 'شاگردِ حذف‌شدنی', token: 'tok-f6'.padEnd(20, 'x') } })
  await db.payment.create({ data: { studentId: s6.id, amount: 100000, status: 'approved', paidAt: new Date() } })
  await db.package.create({ data: { studentId: s6.id, title: 'بستهٔ حذف‌شدنی', sessionsCount: 4, price: 500000 } })
  await db.student.delete({ where: { id: s6.id } }) // قبل از فاز ۲ با Restrict می‌شکست (P2003)
  const leftPayments = await db.payment.count({ where: { studentId: s6.id } })
  const leftPackages = await db.package.count({ where: { studentId: s6.id } })
  assert(leftPayments === 0 && leftPackages === 0, 'پرداخت و بستهٔ شاگردِ حذف‌شده پاک شدند')

  console.log('\n📋 خلاصهٔ کلان (financeOverview)')
  await db.expense.create({ data: { title: 'کرایهٔ تست', amount: 100000 } })
  const ov = await financeOverview()
  assert(typeof ov?.totalDebt === 'number' && typeof ov?.totalPaid === 'number', 'خروجیِ عددیِ سالم')
  assert(ov.monthIncome === 1150000, `درآمدِ ماه = ۲۵۰٬۰۰۰ + ۹۰۰٬۰۰۰ (گرفته: ${ov?.monthIncome})`)
  assert(ov.monthExpense === 100000, `هزینهٔ ماه = ۱۰۰٬۰۰۰ (گرفته: ${ov?.monthExpense})`)
  assert(ov.netProfit === 1050000, `سود خالص = ۱٬۰۵۰٬۰۰۰ (گرفته: ${ov?.netProfit})`)
  assert(Array.isArray(ov.students) && ov.students.length === 5, `پنج شاگردِ باقی‌مانده در خلاصه (گرفته: ${ov?.students.length})`)

  console.log(`\n ——— نتیجه: ${passed} موفق، ${failed} ناموفق ———`)
  await db.$disconnect()
  if (failed > 0) process.exit(1)
}

main().catch((e) => {
  console.error('test-finance crashed:', e)
  process.exit(1)
})
