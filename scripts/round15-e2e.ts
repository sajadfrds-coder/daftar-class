/**
 * دور ۱۵ — e2e ریشه‌های این دور: «محورِ زمانِ دفترِ مالی»
 *
 * الف) تقارنِ شروعِ دفتر:
 *   ۱) جلسهٔ پیش از billingStart → هزینه‌ای تولید نمی‌کند
 *   ۲) پرداختِ پیش از billingStart → بدهیِ جدید را نمی‌خورَد (ریشهٔ اصلی)
 *   ۳) پیش‌پرداختِ پس از شروع → سالم می‌شمارد (debt = ۶۰۰۰۰−۲۰۰۰۰)
 *
 * ب) انقضای پکیج (expiresAt دیگر تزئینی نیست):
 *   ۴) پکیجِ منقضی: فقط جلساتِ پیش از انقضا را می‌پوشاند؛ وضعیت «expired»
 *   ۵) جلسهٔ بعد از انقضا ساعتی صورت‌حساب می‌شود (پولِ پوشش‌دارِ گذشته سوزانده نمی‌شود)
 *   ۶) پکیجِ منقضی در گزارش دیده می‌شود (activePackages با status)
 *   ۷) idempotency: دو بار syncPackages → همان usedSessionIds
 *   ۸) خودشفا: حذفِ جلسهٔ پوشش‌داده‌شده → پوششِ مرده می‌ریزد
 *   ۹) تمدیدِ انقضا (API) → پکیج زنده می‌شود (تابع خالصِ داده، نه تاریخچه)
 *  ۱۰) پکیجِ بدون انقضا با ظرفیت پر → «finished» و هزینه صفر
 *
 * ج) یادآوری بدهی:
 *  ۱۱) آستانهٔ صفر = خاموش — هیچ ردیفی در صف نمی‌رود
 *  ۱۲) شاگردِ تسویه (debt=۰) هیچ‌وقت یادآوری نمی‌گیرد
 *  ۱۳) شاگردِ بدهکار → یادآوری می‌رود + مُهرِ هفتگی می‌خورد
 *  ۱۴) پاسِ دومِ همان هفته → تکراری نمی‌رود (مُهر هفتگی)
 *
 * د) فاکتور چاپی (حساب قفل‌شده — شبیهِ روزِ واقعی که استاد رمز بگذارد):
 *  ۱۵) بدون کوکی و بدون توکن → ۴۰۱ (قبلاً لینکِ «رسید» پنل شاگرد همین‌جا می‌مُرد)
 *  ۱۶) توکنِ خودِ شاگرد → ۲۰۰ با نامش؛ توکنِ شاگردِ دیگر → ۴۰۱ و بدون نام
 *  ۱۷) XSS: یادداشتِ `<script>` فرار یافته می‌شود
 *  ۱۸) فاکتورِ pending: تاریخِ ساخت را «پرداخت» جا نمی‌زند؛ سررسید را نشان می‌دهد
 *
 * هـ) نرخ ریزش:
 *  ۱۹) آرشیوِ قدیمی (۱۰۰ روز) شمرده نمی‌شود؛ آرشیوِ امروز شمرده می‌شود
 */
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { studentFinance, syncPackages } from '@/lib/finance'
import { sendDebtReminders } from '@/lib/telegram-v5'
import { getSetting, setSetting, clearSettingsCache } from '@/lib/settings'
import { entombStudentCascade } from '@/lib/tombstones'

let pass = 0, fail = 0
const fails: string[] = []
function check(ok: boolean, name: string, detail = '') {
  if (ok) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; fails.push(name + ' ' + detail); console.log(`  ✗ ${name} — ${detail}`) }
}
const BASE = 'http://localhost:3000'
const DAY = 24 * 3600_000
const now = Date.now()

const teacher = await db.teacher.findFirst({ where: { role: 'owner' } }) ?? await db.teacher.findFirst()
if (!teacher) throw new Error('استادی در DB نیست')
const TID = teacher.id

// ——— بستر ———
const mkStudent = async (name: string, extra: Record<string, unknown> = {}) => db.student.create({
  data: {
    name, email: `r15${randomBytes(4).toString('hex')}@x.com`, level: 'A1',
    token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
    teacherId: TID, ...extra,
  },
})
const A = await mkStudent('داور۱۵ دفتر', { billingStart: new Date(now - 6 * DAY), hourlyRate: 60000 })
const B = await mkStudent('داور۱۵ بیگانه', { billingStart: new Date(now - 6 * DAY) })
const C = await mkStudent('داور۱۵ تسویه', { billingStart: new Date(now - 2 * DAY), hourlyRate: 60000, telegramChatId: '9900150088' })
const D3 = await mkStudent('داور۱۵ بدهکار', { billingStart: new Date(now - 6 * DAY), hourlyRate: 60000, telegramChatId: '9900150077' })
const E = await mkStudent('داور۱۵ انقضا', { billingStart: new Date(now - 7 * DAY), hourlyRate: 60000 })
const F = await mkStudent('داور۱۵ پکیج‌ساده', { billingStart: new Date(now - 6 * DAY), hourlyRate: 60000 })
const D1 = await mkStudent('داور۱۵ چرن‌جدید', { archived: true })
const D2 = await mkStudent('داور۱۵ چرن‌قدیمی', { archived: true })

const savedThresholdRow = await db.setting.findUnique({ where: { key: 'debtReminderThreshold' } })

try {
  // ————————— الف) تقارنِ محورِ زمان —————————
  await db.session.create({ data: { studentId: A.id, date: new Date(now - 8 * DAY), durationMin: 60, topics: 'جلسهٔ قدیمی دور۱۵', status: 'held', billable: true } })
  await db.session.create({ data: { studentId: A.id, date: new Date(now - 2 * DAY), durationMin: 60, topics: 'جلسهٔ نو دور۱۵', status: 'held', billable: true } })
  await db.payment.create({ data: { studentId: A.id, teacherId: TID, amount: 50000, status: 'approved', paidAt: new Date(now - 9 * DAY) } })
  await db.payment.create({ data: { studentId: A.id, teacherId: TID, amount: 20000, status: 'approved', paidAt: new Date(now - 1 * DAY) } })

  const fA = await studentFinance(A.id)
  check(fA!.billableCount === 1, 'جلسهٔ پیش از شروعِ دفتر هزینه نمی‌سازد', `billableCount=${fA!.billableCount}`)
  check(fA!.charges === 60000, 'هزینه فقط از جلسهٔ داخلِ دفتر (۶۰د × ۶۰۰۰۰)', `charges=${fA!.charges}`)
  check(fA!.paid === 20000, 'پرداختِ قدیمیِ پیش از دفتر بدهی را نمی‌خورَد — پرداختِ جدید می‌شمارد', `paid=${fA!.paid}`)
  check(fA!.debt === 40000, 'debt = ۶۰۰۰۰ − ۲۰۰۰۰', `debt=${fA!.debt}`)

  // ————————— ب) انقضای پکیج —————————
  const Sa = await db.session.create({ data: { studentId: E.id, date: new Date(now - 5 * DAY), durationMin: 60, topics: 'پیش از انقضا', status: 'held', billable: true } })
  const Sb = await db.session.create({ data: { studentId: E.id, date: new Date(now - 1 * DAY), durationMin: 90, topics: 'پس از انقضا', status: 'held', billable: true } })
  const PKG1 = await db.package.create({
    data: {
      studentId: E.id, teacherId: TID, title: 'بستهٔ آزمایش دور۱۵', sessionsCount: 2,
      purchasedAt: new Date(now - 6 * DAY), expiresAt: new Date(now - 3 * DAY),
    },
  })
  await syncPackages()
  let p1 = await db.package.findUnique({ where: { id: PKG1.id } })
  check(p1!.status === 'expired', 'پکیجِ رسیده به انقضا → expired', p1!.status)
  check(p1!.usedCount === 1 && JSON.parse(p1!.usedSessionIds!).length === 1
    && JSON.parse(p1!.usedSessionIds!)[0] === Sa.id,
    'فقط جلسهٔ پیش از انقضا پوشش می‌خورد', p1!.usedSessionIds ?? '')

  const fE = await studentFinance(E.id)
  check(fE!.charges === 90000, 'جلسهٔ بعد از انقضا ساعتی است (۹۰د × ۶۰۰۰۰)', `charges=${fE!.charges}`)
  check(fE!.packageCovered === 1, 'جلسهٔ پیش از انقضا پوشش‌دار است', `covered=${fE!.packageCovered}`)
  check(fE!.activePackages.some((p) => p.status === 'expired'),
    'پکیجِ منقضی در گزارش دیده می‌شود (پنل)', JSON.stringify(fE!.activePackages.map((p) => p.status)))

  // idempotency
  await syncPackages()
  p1 = await db.package.findUnique({ where: { id: PKG1.id } })
  const p1b = await db.package.findUnique({ where: { id: PKG1.id } })
  check(p1!.usedSessionIds === p1b!.usedSessionIds && p1!.usedCount === 1, 'idempotency: sync دوم همان پوشش', p1!.usedSessionIds ?? '')

  // خودشفا: حذف جلسهٔ پوشش‌دار
  await db.session.delete({ where: { id: Sa.id } })
  await syncPackages()
  p1 = await db.package.findUnique({ where: { id: PKG1.id } })
  check(p1!.usedCount === 0 && JSON.parse(p1!.usedSessionIds!).length === 0,
    'حذفِ جلسه → پوششِ مرده نمی‌ماند (بازمحاسبهٔ خالص)', p1!.usedSessionIds ?? '')
  const fE2 = await studentFinance(E.id)
  check(fE2!.charges === 90000, 'بعد از حذفِ جلسهٔ پوشش‌دار هزینهٔ شاگرد تغییر نکرد', `charges=${fE2!.charges}`)

  // تمدید انقضا → زنده می‌شود
  await db.package.update({ where: { id: PKG1.id }, data: { expiresAt: new Date(now + 30 * DAY) } })
  await syncPackages()
  p1 = await db.package.findUnique({ where: { id: PKG1.id } })
  check(p1!.status === 'active' && p1!.usedCount === 1,
    'تمدیدِ انقضا از API → پکیج زنده می‌شود و جلسهٔ بعدی را می‌پوشاند', `${p1!.status} ${p1!.usedCount}`)
  const fE3 = await studentFinance(E.id)
  check(fE3!.charges === 0, 'بعد از تمدید، جلسهٔ باقی‌مانده پوشش‌دار → هزینه صفر', `charges=${fE3!.charges}`)

  // پکیج بدون انقضا
  await db.session.create({ data: { studentId: F.id, date: new Date(now - 4 * DAY), durationMin: 60, topics: 'جلسهٔ پکیجی یک', status: 'held', billable: true } })
  await db.session.create({ data: { studentId: F.id, date: new Date(now - 2 * DAY), durationMin: 60, topics: 'جلسهٔ پکیجی دو', status: 'held', billable: true } })
  await db.package.create({
    data: { studentId: F.id, teacherId: TID, title: 'بستهٔ سادهٔ دور۱۵', sessionsCount: 2, purchasedAt: new Date(now - 5 * DAY) },
  })
  await syncPackages()
  const pF = await db.package.findFirst({ where: { studentId: F.id } })
  const fF = await studentFinance(F.id)
  check(pF!.status === 'finished' && pF!.usedCount === 2, 'پکیجِ بدون انقضای پرشده → finished', `${pF!.status} ${pF!.usedCount}`)
  check(fF!.charges === 0 && fF!.packageCovered === 2, 'هزینهٔ شاگردِ پکیجی صفر', `charges=${fF!.charges} covered=${fF!.packageCovered}`)

  // ————————— ج) یادآوری بدهی —————————
  await db.session.create({ data: { studentId: C.id, date: new Date(now - 1 * DAY), durationMin: 60, topics: 'جلسهٔ تسویه', status: 'held', billable: true } })
  await db.payment.create({ data: { studentId: C.id, teacherId: TID, amount: 60000, status: 'approved', paidAt: new Date(now - 3600_000) } })
  await db.session.create({ data: { studentId: D3.id, date: new Date(now - 2 * DAY), durationMin: 120, topics: 'جلسهٔ بدهکار', status: 'held', billable: true } })
  const fC = await studentFinance(C.id)
  const fD3 = await studentFinance(D3.id)
  check(fC!.debt === 0, 'شاگردِ تسویه debt=۰', `debt=${fC!.debt}`)
  check(fD3!.debt === 120000, 'شاگردِ بدهکار debt=۱۲۰۰۰۰', `debt=${fD3!.debt}`)

  const outboxCount = async (chat?: string) =>
    db.botOutbox.count({ where: chat ? { chatId: chat } : { OR: [{ chatId: '9900150077' }, { chatId: '9900150088' }] } })

  // آستانهٔ صفر = خاموش
  await setSetting('debtReminderThreshold', 0)
  const before0 = await outboxCount()
  const sent0 = await sendDebtReminders()
  const after0 = await outboxCount()
  check(sent0 === 0 && before0 === after0, 'آستانهٔ ۰ = یادآوری خاموش — هیچ ردیفی در صف نمی‌رود', `sent=${sent0} صف=${before0}→${after0}`)

  // آستانهٔ ۱۰۰۰۰۰: بدهکار شانس گرفتن دارد، تسویه هرگز
  // شبکهٔ سندباکس یا تلگرام را می‌رسد (ردیف صف: تحویل تضمین‌شده) یا نمی‌رسد
  // (خطای پایدار چتِ جعلی: تحویل نشد). ریشهٔ این دور فقط یک چیز تضمین می‌کند:
  // مُهرِ «یادآوری رفت» دقیقاً به تحویل گره خورده است — نه به تلاش.
  await setSetting('debtReminderThreshold', 100000)
  const sent1 = await sendDebtReminders()
  const d3Rows = await outboxCount('9900150077')
  const d3After = await db.student.findUnique({ where: { id: D3.id }, select: { debtRemindedAt: true } })
  const cAfter = await db.student.findUnique({ where: { id: C.id }, select: { debtRemindedAt: true } })
  check(Boolean(d3After!.debtRemindedAt) === (d3Rows > 0),
    'مُهرِ یادآوری ⇔ تحویل واقعی/صف (تا پیش از این بی‌قید مُهر می‌خورد)',
    `stamped=${Boolean(d3After!.debtRemindedAt)} rows=${d3Rows}`)
  check(sent1 === (d3Rows > 0 ? 1 : 0), 'شمارندهٔ sent فقط تحویل‌شده‌ها را می‌شمارد', `sent=${sent1} rows=${d3Rows}`)
  check(!cAfter!.debtRemindedAt && (await outboxCount('9900150088')) === 0,
    'شاگردِ تسویه (debt=۰) هیچ یادآوری/مُهری نگرفت', 'chat 9900150088')

  // پاسِ دوم همان هفته: مُهر که خورده باشد تکراری نمی‌رود؛ تحویل نشده باشد تلاش دوباره مجاز است
  const sent2 = await sendDebtReminders()
  const d3Rows2 = await outboxCount('9900150077')
  const d3After2 = await db.student.findUnique({ where: { id: D3.id }, select: { debtRemindedAt: true } })
  const stamped1 = Boolean(d3After!.debtRemindedAt)
  if (stamped1) {
    check(sent2 === 0 && d3Rows2 === d3Rows && Boolean(d3After2!.debtRemindedAt),
      'مُهرِ هفتگی: پاسِ دوم تکراری نمی‌فرستد', `sent=${sent2} rows=${d3Rows}→${d3Rows2}`)
  } else {
    check(sent2 === (d3Rows2 > d3Rows ? 1 : 0) && Boolean(d3After2!.debtRemindedAt) === (d3Rows2 > 0),
      'بدونِ مُهر: تلاش دوباره مجاز — و باز هم مُهر ⇔ تحویل', `sent=${sent2} rows=${d3Rows}→${d3Rows2}`)
  }

  // ————————— د) فاکتور چاپی —————————
  // شبیه‌سازیِ روزِ قفل: استاد رمز می‌گذارد — مسیرِ شاگردِ بدونِ توکن باید بمیرد، با توکن باید زنده باشد
  await db.teacher.update({ where: { id: TID }, data: { passwordHash: 'r15-temp-lock' } })
  try {
    const PA1 = await db.payment.create({
      data: { studentId: A.id, teacherId: TID, amount: 30000, status: 'approved', paidAt: new Date(now - 1 * DAY), note: '<script>alert(15)</script>' },
    })
    const PA2 = await db.payment.create({
      data: { studentId: A.id, teacherId: TID, amount: 70000, status: 'pending', dueAt: new Date(now + 5 * DAY), paidAt: new Date(now - 60_000) },
    })
    await db.payment.create({ data: { studentId: B.id, teacherId: TID, amount: 50000, status: 'approved', paidAt: new Date(now - DAY) } })

    const Atoken = (await db.student.findUnique({ where: { id: A.id }, select: { token: true } }))!.token
    const Btoken = (await db.student.findUnique({ where: { id: B.id }, select: { token: true } }))!.token

    const rNo = await fetch(`${BASE}/api/finance/invoice/${PA1.id}`)
    check(rNo.status === 401, 'حسابِ قفل: بدونِ کوکی/توکن → ۴۰۱', `status=${rNo.status}`)

    const rSelf = await fetch(`${BASE}/api/finance/invoice/${PA1.id}?s=${encodeURIComponent(Atoken)}`)
    const bodySelf = await rSelf.text()
    check(rSelf.status === 200 && bodySelf.includes('داور۱۵ دفتر'), 'توکنِ خودِ شاگرد → ۲۰۰ با نامش (لینکِ رسیده دیگر نمی‌میرد)', `status=${rSelf.status}`)

    const rCross = await fetch(`${BASE}/api/finance/invoice/${PA1.id}?s=${encodeURIComponent(Btoken)}`)
    const bodyCross = await rCross.text()
    check(rCross.status === 401 && !bodyCross.includes('داور۱۵ دفتر'), 'توکنِ شاگردِ دیگر → ۴۰۱ بدونِ لو رفتنِ نام', `status=${rCross.status}`)

    check(bodySelf.includes('&lt;script&gt;') && !bodySelf.includes('<script>alert'), 'XSS: یادداشتِ <script> فرار یافته', 'escape-check')

    const rPend = await fetch(`${BASE}/api/finance/invoice/${PA2.id}?s=${encodeURIComponent(Atoken)}`)
    const bodyPend = await rPend.text()
    check(rPend.status === 200 && bodyPend.includes('سررسید') && bodyPend.includes('در انتظار تایید') && !bodyPend.includes('تاریخ پرداخت'),
      'فاکتورِ pending: تاریخِ ساخت را «پرداخت» جا نمی‌زند؛ سررسید می‌گوید', `status=${rPend.status}`)
  } finally {
    await db.teacher.update({ where: { id: TID }, data: { passwordHash: '-' } })
  }

  // ————————— هـ) نرخ ریزش (cutoff واقعی) —————————
  // D1: امروز آرشیو شد؛ D2: آرشیوِ قدیمی (مُهر ۱۰۰ روز پیش، مثل آرشیوِ واقعی قدیمی)
  // دور ۱۷ — تست دیگر فرضِ «دادهٔ زنده خالی است» ندارد: دیتابیس واقعی ممکن است
  // شاگردِ آرشیوشدهٔ تازهٔ همین استاد را داشته باشد (شاهدِ زندهٔ ۲۰۲۶-۱۲-۱۳:
  // «سجاد رضایی» آرشیو شد و تست ۱۳٪ به‌جای ۷٪ می‌دید). پایهٔ موجودِ پیش از
  // آزمون شمرده می‌شود و انتظار دقیقاً «پایه + D1» می‌شود — تست روی دادهٔ
  // واقعی هم سالم می‌ماند و فقط رفتارِ cutoff را می‌سنجد.
  await db.$executeRawUnsafe('UPDATE Student SET updatedAt = ? WHERE id = ?', new Date(now - 100 * DAY).getTime(), D2.id)
  const churnCutoff = new Date(Date.now() - 90 * 24 * 3600 * 1000)
  const archivedBefore = await db.student.count({ where: { archived: true, teacherId: TID, updatedAt: { gte: churnCutoff } } })
  const activeBefore = await db.student.count({ where: { archived: false, teacherId: TID } })
  const { financeOverview } = await import('@/lib/finance')
  const ov = await financeOverview(TID)
  const expectedChurn = Math.round((archivedBefore / (activeBefore + archivedBefore)) * 100)
  check(ov.churnRate === expectedChurn,
    `ریزش فقط آرشیوِ ۹۰روزه را می‌شمرد (${archivedBefore} از ${activeBefore + archivedBefore} = ${expectedChurn}٪)`, `got=${ov.churnRate}`)
} finally {
  // ——— پاک‌سازی کامل + بازیابیِ تنظیمات ———
  const all = await db.student.findMany({ where: { name: { startsWith: 'داور۱۵' } }, select: { id: true } })
  for (const s of all) {
    await entombStudentCascade(s.id).catch(() => {})
    await db.student.deleteMany({ where: { id: s.id } }).catch(() => {})
  }
  await db.session.deleteMany({ where: { student: { name: { startsWith: 'داور۱۵' } } } }).catch(() => {})
  await db.payment.deleteMany({ where: { note: { contains: 'r15' } } }).catch(() => {})
  await db.botOutbox.deleteMany({ where: { OR: [{ chatId: '9900150077' }, { chatId: '9900150088' }] } }).catch(() => {})
  if (savedThresholdRow) {
    await setSetting('debtReminderThreshold', JSON.parse(savedThresholdRow.value))
  } else {
    await db.setting.delete({ where: { key: 'debtReminderThreshold' } }).catch(() => {})
  }
  clearSettingsCache()
  await db.teacher.update({ where: { id: TID }, data: { passwordHash: '-' } }).catch(() => {})
  console.log('🧹 مصنوع‌های دور ۱۵ پاک شدند؛ آستانه و رمزِ بازِ استاد بازیابی شدند')
}

console.log(`\n===== دور ۱۵: ${pass} موفق | ${fail} خطا =====`)
if (fail > 0) { console.log(fails.join('\n')); process.exit(1) }
process.exit(0)
