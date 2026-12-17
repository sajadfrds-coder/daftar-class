import { db } from '@/lib/db'
import { getSetting, setSetting } from '@/lib/settings'
import { persianMonthStart, getJalaliParts, jalaliToDate } from '@/lib/jalali'

/**
 * موتور مالی (فاز ۱) — نرخ ساعتی، بدهی خودکار، پکیج، درآمد، هزینه.
 *
 * منطق دفتر کل:
 *   بدهی = (جلسات قابل‌صورت‌حسابِ بدون پکیج × نرخ مؤثر) − پرداخت‌های تاییدشده
 *   جلسهٔ زیر پوشش پکیج هزینه‌ای تولید نمی‌کند (پولش موقع خریدِ پکیج وارد شده).
 *
 * «شروع صورت‌حساب» (تنظیم financeStartAt یا billingStart هر شاگرد) تضمین می‌کند
 * جلسات قدیمیِ قبل از فعال‌کردن ماژول مالی، بدهی تولید نکنند.
 */

export interface BillingSession {
  id: string
  date: Date
  durationMin: number
  status: string
  billable: boolean
  groupId: string | null
}

export interface FinanceStudentSummary {
  studentId: string
  name: string
  rate: number
  discountPercent: number
  billableCount: number
  billableMinutes: number
  packageCovered: number
  charges: number
  paid: number
  debt: number
  activePackages: {
    id: string
    title: string
    sessionsCount: number
    usedCount: number
    remaining: number
    status: string
    expiresAt: string | null
  }[]
}

/** نرخ پیش‌فرض ساعتی کل کلاس (تومان) */
export async function getDefaultRate(): Promise<number> {
  return (await getSetting<number>('defaultHourlyRate')) || 0
}

export async function setDefaultRate(rate: number): Promise<void> {
  await setSetting('defaultHourlyRate', Math.max(0, Math.round(rate)))
}

/** تاریخ شروع صورت‌حساب سراسری — اولین بار که مالی باز شود همان لحظه ثبت می‌شود */
export async function ensureFinanceStart(): Promise<Date> {
  let v = await getSetting<string>('financeStartAt')
  if (!v) {
    v = new Date().toISOString()
    await setSetting('financeStartAt', v)
  }
  return new Date(v)
}

export async function getDebtThreshold(): Promise<number> {
  return (await getSetting<number>('debtReminderThreshold')) ?? 500000
}

/** آیا ماژول مالی تا حالا فعال شده؟ (برای پیام راهنمای اولین بار) */
export async function financeEnabled(): Promise<boolean> {
  return (await getSetting<string>('financeStartAt')) !== null
}

function parseIds(json: string | null | undefined): string[] {
  if (!json) return []
  try {
    const arr = JSON.parse(json)
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

/**
 * هم‌گام‌سازی مصرف پکیج‌ها — idempotent و بازمحاسبه‌شونده:
 * برای هر شاگرد، جلساتِ قابل‌صورت‌حساب (برگزار/جبرانی، از شروع صورت‌حساب، به‌ترتیب زمان)
 * به پکیج‌های فعالِ او (به‌ترتیب خرید) تخصیص می‌یابند تا ظرفیت پکیج‌ها پر شود.
 *
 * دور ۱۵ — انقضای پکیج دیگر تزئینی نیست:
 * پوشش یک «تابعِ خالص» از دادهٔ فعلی است (جلسات × پکیج‌ها) — هیچ ردیفی به تاریخچهٔ
 * نوشتارهای قبلی وابسته نمی‌ماند. پکیجِ رسیده به expiresAt:
 *   • فقط جلساتِ «پیش از انقضا» را می‌پوشاند (جلسهٔ بعد از انقضا ساعتی صورت‌حساب می‌شود)
 *   • وضعیتش «expired» می‌شود و در گزارش مالی دیده می‌شود
 * چون پوشش هر بار از نو بازمحاسبه می‌شود، جابه‌جایی تاریخ جلسه یا تمدید پکیج
 * خودش را اصلاح می‌کند (خودشفا).
 */
export async function syncPackages(teacherId?: string | null): Promise<void> {
  const financeStart = await ensureFinanceStart()
  const students = await db.student.findMany({
    where: {
      archived: false,
      ...(teacherId ? { teacherId } : {}),
    },
    select: { id: true, billingStart: true, createdAt: true },
  })

  const now = Date.now()

  for (const s of students) {
    const start = s.billingStart ?? financeStart
    // دور ۱۵ — همهٔ پکیج‌ها (هر وضعیتی) از نو محاسبه می‌شوند: پوششِ نهایی
    // تابعِ خالصِ دادهٔ امروز است، نه تابعِ نوشتارهای قبلی. «expired» هم اگر
    // استاد تاریخ انقضا را از پنل/API تمدید کند زنده می‌شود.
    const packages = await db.package.findMany({
      where: { studentId: s.id },
      orderBy: { purchasedAt: 'asc' },
    })
    if (packages.length === 0) continue

    const sessions = await db.session.findMany({
      where: {
        studentId: s.id,
        billable: true,
        status: { in: ['held', 'makeup'] },
        date: { gte: start },
      },
      orderBy: { date: 'asc' },
      select: { id: true, date: true },
    })

    // تخصیص حریصانه با یک نشانگر مشترک: هر پکیج جلساتِ بعدیِ بدونِ تخصیص را
    // می‌گیرد — اما نه بیشتر از تاریخ انقضایش (دور ۱۵)
    let si = 0
    for (const p of packages) {
      const cut = p.expiresAt ? p.expiresAt.getTime() : null
      const expiredNow = cut !== null && cut <= now
      const list: string[] = []
      while (list.length < p.sessionsCount && si < sessions.length) {
        if (cut !== null && sessions[si].date.getTime() > cut) break
        list.push(sessions[si].id)
        si++
      }
      const status = expiredNow ? 'expired' : list.length >= p.sessionsCount ? 'finished' : 'active'
      // اپدیت فوق‌سنگین — نظرسنجی پایان دوره: بسته‌ای که همین الان «تمام» شد
      // (نه قبلاً تمام‌شده) یک‌بار برای شاگرد کارت نظرسنجی می‌گیرد — idempotent
      // با refId یکتای `${id}:end`؛ ماتریس اعلان شاگرد (کلید surveys) در
      // sendCourseSurvey رعایت می‌شود
      const justFinished = status === 'finished' && p.status !== 'finished'
      // فقط وقتی بنویس که فرق کرده باشد
      const prevIds = parseIds(p.usedSessionIds)
      if (p.usedCount !== list.length || JSON.stringify(prevIds) !== JSON.stringify(list) || p.status !== status) {
        await db.package.update({
          where: { id: p.id },
          data: {
            usedCount: list.length,
            usedSessionIds: JSON.stringify(list),
            status,
          },
        })
        if (justFinished) {
          const { sendCourseSurvey } = await import('@/lib/course-survey')
          void sendCourseSurvey(s.id, 'package-end', `${p.id}:end`, p.title).catch(() => {})
        }
      }
    }
  }
}

/** بدهی و خلاصهٔ مالی یک شاگرد */
export async function studentFinance(studentId: string): Promise<FinanceStudentSummary | null> {
  const student = await db.student.findUnique({
    where: { id: studentId },
    select: {
      id: true,
      name: true,
      hourlyRate: true,
      discountPercent: true,
      billingStart: true,
      createdAt: true,
    },
  })
  if (!student) return null

  const financeStart = await ensureFinanceStart()
  const ledgerStart = student.billingStart ?? financeStart
  const [defaultRate, sessions, payments, packages] = await Promise.all([
    getDefaultRate(),
    db.session.findMany({
      where: {
        studentId,
        billable: true,
        status: { in: ['held', 'makeup'] },
        date: { gte: ledgerStart },
      },
      select: { id: true, durationMin: true },
    }),
    db.payment.aggregate({
      // دور ۱۵ — تقارن محور زمان: هزینه‌ها از شروع دفتر می‌آیند، پرداخت‌ها هم.
      // پرداختِ «پیش از فعال‌شدن دفتر مالی» (مثلاً برای جلسات قدیمی) نباید
      // بدهیِ جلساتِ جدید را بی‌صدا بخورَد. پیش‌پرداختِ پس از شروع سالم است.
      where: { studentId, status: 'approved', paidAt: { gte: ledgerStart } },
      _sum: { amount: true },
    }),
    db.package.findMany({
      where: { studentId },
      orderBy: { purchasedAt: 'desc' },
    }),
  ])

  const covered = new Set<string>()
  for (const p of packages) {
    // دور ۱۵ — پکیجِ منقضی هم پولش را خرجِ جلساتِ پیش از انقضایش کرده؛
    // پوششش باید در دفتر بماند وگرنه جلساتِ پرداخت‌شده دوباره ساعتی می‌شوند
    if (p.status === 'active' || p.status === 'finished' || p.status === 'expired') {
      for (const sid of parseIds(p.usedSessionIds)) covered.add(sid)
    }
  }

  const rate = student.hourlyRate ?? defaultRate
  const effRate = Math.round(rate * (1 - (student.discountPercent ?? 0) / 100))
  let charges = 0
  let billableMin = 0
  let hourlyCount = 0
  for (const s of sessions) {
    if (covered.has(s.id)) continue
    charges += Math.round((effRate * s.durationMin) / 60)
    billableMin += s.durationMin
    hourlyCount++
  }

  const paid = payments._sum.amount || 0
  return {
    studentId: student.id,
    name: student.name,
    rate: effRate,
    discountPercent: student.discountPercent ?? 0,
    billableCount: sessions.length,
    billableMinutes: sessions.reduce((a, s) => a + s.durationMin, 0),
    packageCovered: covered.size,
    charges,
    paid,
    debt: charges - paid,
    activePackages: packages
      // دور ۱۵ — پکیجِ منقضی هم دیده می‌شود: پولش خرج شده و معلم باید
      // بداند چه شد؛ فقط در ستون «پکیج فعال» پنل فیلتر می‌شود (status==='active')
      .map((p) => ({
        id: p.id,
        title: p.title,
        sessionsCount: p.sessionsCount,
        usedCount: p.usedCount,
        remaining: Math.max(0, p.sessionsCount - p.usedCount),
        status: p.status,
        expiresAt: p.expiresAt?.toISOString() ?? null,
      })),
  }
}

/** خلاصهٔ مالی همهٔ شاگردهای یک استاد + شاخص‌های کلان */
export async function financeOverview(teacherId?: string | null) {
  await syncPackages(teacherId)
  const [students, financeStart, defaultRate, threshold] = await Promise.all([
    db.student.findMany({
      where: { archived: false, ...(teacherId ? { teacherId } : {}) },
      select: { id: true },
    }),
    ensureFinanceStart(),
    getDefaultRate(),
    getDebtThreshold(),
  ])

  const rows: FinanceStudentSummary[] = []
  for (const s of students) {
    const f = await studentFinance(s.id)
    if (f) rows.push(f)
  }

  // درآمد ماه شمسی جاری
  const monthStart = persianMonthStart(new Date())
  // پایان ماه شمسی = نیمه‌شبِ روز اولِ ماه شمسی بعدی — setMonth گرم‌شمسی
  // مرز ماه را جابه‌جا می‌کند و جلساتِ روز مرزی را دوبل/جاافتاده می‌شمارد
  const { jy, jm } = getJalaliParts(new Date())
  const monthEnd = jm === 12 ? jalaliToDate(jy + 1, 1, 1) : jalaliToDate(jy, jm + 1, 1)
  monthEnd.setHours(0, 0, 0, 0)
  const wherePayments = {
    status: 'approved' as const,
    paidAt: { gte: monthStart, lt: monthEnd },
    ...(teacherId ? { teacherId } : {}),
  }
  const [monthPayments, monthExpenses, prevPayments, sessionsMonth, expensesAll] = await Promise.all([
    db.payment.aggregate({ where: wherePayments, _sum: { amount: true }, _count: true }),
    db.expense.aggregate({
      where: { spentAt: { gte: monthStart, lt: monthEnd }, ...(teacherId ? { teacherId } : {}) },
      _sum: { amount: true },
    }),
    // درآمد ۶ ماه اخیر برای نمودار
    db.payment.findMany({
      where: { status: 'approved', ...(teacherId ? { teacherId } : {}) },
      select: { amount: true, paidAt: true },
      orderBy: { paidAt: 'desc' },
      take: 500,
    }),
    db.session.findMany({
      where: {
        status: { in: ['held', 'makeup'] },
        date: { gte: monthStart, lt: monthEnd },
        ...(teacherId ? { student: { teacherId } } : {}),
      },
      select: { durationMin: true },
    }),
    db.expense.findMany({
      where: { ...(teacherId ? { teacherId } : {}) },
      select: { amount: true, spentAt: true },
      orderBy: { spentAt: 'desc' },
      take: 500,
    }),
  ])

  const monthIncome = monthPayments._sum.amount || 0
  const taughtMinutes = sessionsMonth.reduce((a, s) => a + s.durationMin, 0)
  const monthExpense = monthExpenses._sum.amount || 0

  // درآمد به تفکیک ماه شمسی (۶ ماه اخیر)
  const byMonth = new Map<string, number>()
  for (const p of prevPayments) {
    // دور ۲۲: paidAt ممکن است null باشد (ردیف‌های تاریخی/همگام‌شده) — این چرخه رد می‌شوند
    if (!p.paidAt) continue
    const j = getJalaliParts(p.paidAt)
    const key = `${j.jy}-${String(j.jm).padStart(2, '0')}`
    byMonth.set(key, (byMonth.get(key) || 0) + p.amount)
  }
  const incomeByMonth = [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-6)
  const expenseByMonth = new Map<string, number>()
  for (const p of expensesAll) {
    const j = getJalaliParts(p.spentAt)
    const key = `${j.jy}-${String(j.jm).padStart(2, '0')}`
    expenseByMonth.set(key, (expenseByMonth.get(key) || 0) + p.amount)
  }
  const expensesByMonth = [...expenseByMonth.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-6)

  // نرخ تمدید پکیج: پکیج‌های تمام‌شده‌ای که شاگردشان بعداً پکیج دیگری خریده
  const packages = await db.package.findMany({
    where: { ...(teacherId ? { teacherId } : {}) },
    select: { studentId: true, status: true, purchasedAt: true, sessionsCount: true, usedCount: true },
  })
  const finished = packages.filter((p) => p.status === 'finished' || p.usedCount >= p.sessionsCount)
  const renewed = finished.filter((f) =>
    packages.some(
      (p) => p.studentId === f.studentId && p.purchasedAt > f.purchasedAt
    )
  )
  const renewalRate = finished.length ? Math.round((renewed.length / finished.length) * 100) : null

  // نرخ ریزش: شاگردهای آرشیوشده/تمام‌شده در ۹۰ روز اخیر
  // دور ۱۵ — cutoff قبلاً محاسبه می‌شد و هیچ‌جا به کار نمی‌رفت (کد مرده):
  // چرخِ «۹۰ روز اخیر» واقعی نبود و همهٔ آرشیوِ تاریخی را می‌شمرد.
  // آرشیو لحظه‌ای ستونِ مشخصی ندارد؛ updatedAt (که موقع آرشیوشدن تازه
  // می‌شود) نزدیک‌ترین شاهدِ قابل اتکاست.
  const churnCutoff = new Date(Date.now() - 90 * 24 * 3600 * 1000)
  const [archivedRecent, activeCount] = await Promise.all([
    db.student.count({
      where: {
        archived: true,
        updatedAt: { gte: churnCutoff },
        ...(teacherId ? { teacherId } : {}),
      },
    }),
    db.student.count({ where: { archived: false, ...(teacherId ? { teacherId } : {}) } }),
  ])
  const churnRate = activeCount + archivedRecent > 0 ? Math.round((archivedRecent / (activeCount + archivedRecent)) * 100) : 0

  return {
    financeStart: financeStart.toISOString(),
    defaultRate,
    debtThreshold: threshold,
    students: rows.sort((a, b) => b.debt - a.debt),
    totalDebt: rows.reduce((a, r) => a + Math.max(0, r.debt), 0),
    totalPaid: rows.reduce((a, r) => a + r.paid, 0),
    monthIncome,
    monthPaymentCount: monthPayments._count,
    monthExpense,
    netProfit: monthIncome - monthExpense,
    taughtHours: Math.round((taughtMinutes / 60) * 10) / 10,
    incomePerHour: taughtMinutes > 0 ? Math.round(monthIncome / (taughtMinutes / 60)) : null,
    incomeByMonth,
    expensesByMonth,
    renewalRate,
    churnRate,
  }
}

/** فرمت مبلغ تومان با جداکنندهٔ هزارگان فارسی */
export function formatToman(n: number): string {
  return Math.round(n).toLocaleString('fa-IR')
}

export { parseIds }
