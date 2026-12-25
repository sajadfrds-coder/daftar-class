import { db } from '@/lib/db'
import { getSetting, setSetting } from '@/lib/settings'
import { persianMonthStart, getJalaliParts, jalaliToDate } from '@/lib/jalali'
import { tehranMidnight } from '@/lib/tz'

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

/**
 * دور ۳۴ (مرحلهٔ ۳۰ ممیزی) — هستهٔ خالصِ تخصیص پکیج، جدا از DB تا تست‌پذیر شود.
 * ورودی: پکیج‌های یک شاگرد (به‌ترتیب خرید) + جلساتِ قابل‌صورت‌حسابِ پس از شروعِ
 * دفتر (به‌ترتیب زمان). خروجی: به‌روزرسانی‌های لازم (id → usedSessionIds/status).
 * قواعد (دور ۱۵): پوشش تابعی خالص از دادهٔ فعلی است؛ پکیجِ منقضی فقط جلساتِ
 * پیش از انقضا را می‌پوشاند و جلسهٔ بعدش ساعتی صورت‌حساب می‌شود.
 */
export interface PkgAllocInput {
  id: string
  sessionsCount: number
  expiresAt: Date | null
}
export interface PkgAllocUpdate {
  id: string
  usedSessionIds: string[]
  status: 'active' | 'finished' | 'expired'
}
export function allocatePackageCoverage(
  packages: PkgAllocInput[],
  sessions: { id: string; date: Date }[],
  now = Date.now()
): PkgAllocUpdate[] {
  const updates: PkgAllocUpdate[] = []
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
    updates.push({ id: p.id, usedSessionIds: list, status })
  }
  return updates
}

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

  // دور ۳۱ (مرحلهٔ ۲۶ ممیزی) — حذف N+1: قبلاً برای «هر» شاگرد دو کوئری جدا
  // (پکیج‌ها + جلسات) زده می‌شد؛ با ۱۰۰ شاگرد یعنی ~۲۰۰ کوئری در هر بارِ باز
  // کردن تب مالی/یادآوری بدهی. اکنون هر دو لیست یک‌جا و گروهی خوانده می‌شوند و
  // حلقهٔ تخصیص فقط روی حافظه می‌چرخد — نتیجهٔ محاسباتی همان است.
  const studentIds = students.map((s) => s.id)
  // اپدیت فوق‌سنگین — title هم لود می‌شود تا کارت نظرسنجی پایان دوره اسم بسته را داشته باشد
  type PkgRow = { id: string; studentId: string; title: string; sessionsCount: number; usedCount: number; usedSessionIds: string | null; status: string; expiresAt: Date | null; purchasedAt: Date }
  type SessRow = { id: string; studentId: string; date: Date }
  let allPackages: PkgRow[] = []
  let allSessions: SessRow[] = []
  if (studentIds.length) {
    const [pkgRows, sessRows] = await Promise.all([
      db.package.findMany({
        where: { studentId: { in: studentIds } },
        orderBy: [{ studentId: 'asc' }, { purchasedAt: 'asc' }],
        select: {
          id: true, studentId: true, title: true, sessionsCount: true, usedCount: true,
          usedSessionIds: true, status: true, expiresAt: true, purchasedAt: true,
        },
      }),
      db.session.findMany({
        where: {
          studentId: { in: studentIds },
          billable: true,
          status: { in: ['held', 'makeup'] },
        },
        orderBy: { date: 'asc' },
        select: { id: true, studentId: true, date: true },
      }),
    ])
    allPackages = pkgRows
    allSessions = sessRows
  }

  const packagesByStudent = new Map<string, PkgRow[]>()
  for (const p of allPackages) {
    const list = packagesByStudent.get(p.studentId) || []
    list.push(p)
    packagesByStudent.set(p.studentId, list)
  }
  const sessionsByStudent = new Map<string, SessRow[]>()
  for (const s of allSessions) {
    const list = sessionsByStudent.get(s.studentId) || []
    list.push(s)
    sessionsByStudent.set(s.studentId, list)
  }

  // جلساتِ هر شاگرد با شروعِ دفترِ خودش فیلتر می‌شود (مثل قبل)
  for (const s of students) {
    const start = s.billingStart ?? financeStart
    const packages = packagesByStudent.get(s.id) || []
    if (packages.length === 0) continue

    const sessions = (sessionsByStudent.get(s.id) || []).filter((x) => x.date >= start)

    // دور ۳۴ (مرحلهٔ ۳۰) — تخصیص از هستهٔ خالصِ تست‌شده می‌آید (allocatePackageCoverage)
    // اپدیت فوق‌سنگین — نظرسنجی پایان دوره روی تخصیصِ هستهٔ خالص سوار شد:
    // بسته‌ای که همین الان «تمام» شد (نه قبلاً تمام‌شده) یک‌بار برای شاگرد
    // کارت نظرسنجی می‌گیرد — idempotent با refId یکتای `${id}:end`؛ ماتریس
    // اعلان شاگرد (کلید surveys) در sendCourseSurvey رعایت می‌شود
    for (const u of allocatePackageCoverage(packages, sessions, now)) {
      const p = packages.find((x) => x.id === u.id)!
      const list = u.usedSessionIds
      const status = u.status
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
  const rows = await studentsFinanceBatch([studentId])
  return rows[0] ?? null
}

/**
 * دور ۳۱ (مرحلهٔ ۲۶ ممیزی) — بدهی و خلاصهٔ مالیِ «چند شاگرد» با کوئری‌های گروهی.
 * قبلاً financeOverview برای هر شاگرد studentFinance جدا صدا می‌زد (~۵ کوئری هرکدام:
 * شاگرد + ۳ لیست + تنظیمات) → با ۱۰۰ شاگرد ~۵۰۰+ کوئری در هر باز کردن تب مالی.
 * منطق محاسباتی (پوشش پکیج، نرخ مؤثر، سقف‌ها) بیت‌به‌بیت همان studentFinance است.
 */
export async function studentsFinanceBatch(studentIds: string[]): Promise<FinanceStudentSummary[]> {
  if (studentIds.length === 0) return []
  const [students, financeStart, defaultRate] = await Promise.all([
    db.student.findMany({
      where: { id: { in: studentIds } },
      select: {
        id: true, name: true, hourlyRate: true, discountPercent: true, billingStart: true, createdAt: true,
      },
    }),
    ensureFinanceStart(),
    getDefaultRate(),
  ])
  if (students.length === 0) return []

  const [sessions, payments, packages] = await Promise.all([
    db.session.findMany({
      where: {
        studentId: { in: students.map((s) => s.id) },
        billable: true,
        status: { in: ['held', 'makeup'] },
      },
      select: { id: true, studentId: true, durationMin: true, date: true },
    }),
    db.payment.findMany({
      // دور ۱۵ — تقارن محور زمان: پرداختِ «پیش از فعال‌شدن دفتر مالی» بدهیِ
      // جلساتِ جدید را بی‌صدا نمی‌خورَد؛ چون شروعِ دفترِ هر شاگرد فرق دارد،
      // ردیف‌ها با paidAt خوانده می‌شوند و در حلقهٔ پایین با ledgerStart خودِ
      // شاگرد فیلتر می‌شوند (دقت: همان نتیجهٔ aggregate تک‌شاگردیِ قبلی).
      where: { studentId: { in: students.map((s) => s.id) }, status: 'approved', paidAt: { not: null } },
      select: { studentId: true, amount: true, paidAt: true },
    }),
    db.package.findMany({
      where: { studentId: { in: students.map((s) => s.id) } },
      orderBy: { purchasedAt: 'desc' },
      select: {
        id: true, studentId: true, title: true, sessionsCount: true, usedCount: true,
        status: true, expiresAt: true, usedSessionIds: true,
      },
    }),
  ])

  const paidRowsByStudent = new Map<string, { amount: number; paidAt: Date }[]>()
  for (const p of payments) {
    const list = paidRowsByStudent.get(p.studentId) || []
    list.push({ amount: p.amount, paidAt: p.paidAt as unknown as Date })
    paidRowsByStudent.set(p.studentId, list)
  }
  const sessionsByStudent = new Map<string, typeof sessions>()
  for (const s of sessions) {
    const list = sessionsByStudent.get(s.studentId) || []
    list.push(s)
    sessionsByStudent.set(s.studentId, list)
  }
  const packagesByStudent = new Map<string, typeof packages>()
  for (const p of packages) {
    const list = packagesByStudent.get(p.studentId) || []
    list.push(p)
    packagesByStudent.set(p.studentId, list)
  }

  const rows: FinanceStudentSummary[] = []
  for (const student of students) {
    // پرداخت‌ها فقط از شروع دفترِ خودِ شاگرد حساب می‌شوند (تقارن با نسخهٔ قبل)
    const ledgerStart = student.billingStart ?? financeStart
    let paid = 0
    for (const p of paidRowsByStudent.get(student.id) || []) {
      if (p.paidAt >= ledgerStart) paid += p.amount
    }

    const myPackages = packagesByStudent.get(student.id) || []
    const covered = new Set<string>()
    for (const p of myPackages) {
      // دور ۱۵ — پکیجِ منقضی هم پولش را خرجِ جلساتِ پیش از انقضایش کرده
      if (p.status === 'active' || p.status === 'finished' || p.status === 'expired') {
        for (const sid of parseIds(p.usedSessionIds)) covered.add(sid)
      }
    }
    const rate = student.hourlyRate ?? defaultRate
    const effRate = Math.round(rate * (1 - (student.discountPercent ?? 0) / 100))
    let charges = 0
    let billableMin = 0
    const mySessions = (sessionsByStudent.get(student.id) || []).filter((x) => {
      // جلسات قبل از شروع دفترِ شاگرد بدهی نمی‌سازند (مثل نسخهٔ تک‌شاگردی)
      const d = x.date ?? null
      return d !== null && d >= ledgerStart
    })
    for (const s of mySessions) {
      if (covered.has(s.id)) continue
      charges += Math.round((effRate * s.durationMin) / 60)
      billableMin += s.durationMin
    }
    rows.push({
      studentId: student.id,
      name: student.name,
      rate: effRate,
      discountPercent: student.discountPercent ?? 0,
      billableCount: mySessions.length,
      billableMinutes: billableMin,
      packageCovered: covered.size,
      charges,
      paid,
      debt: charges - paid,
      activePackages: myPackages
        .map((p) => ({
          id: p.id,
          title: p.title,
          sessionsCount: p.sessionsCount,
          usedCount: p.usedCount,
          remaining: Math.max(0, p.sessionsCount - p.usedCount),
          status: p.status,
          expiresAt: p.expiresAt?.toISOString() ?? null,
        })),
    })
  }
  return rows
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
  // دور ۳۱ (مرحلهٔ ۲۶ ممیزی) — حذف N+1: قبلاً این حلقه برای هر شاگرد
  // studentFinance (۵ کوئری) صدا می‌زد؛ اکنون یک studentsFinanceBatch گروهی.
  const rowsBatch = await studentsFinanceBatch(students.map((s) => s.id))
  rows.push(...rowsBatch)

  // درآمد ماه شمسی جاری
  const monthStart = persianMonthStart(new Date())
  // دور ۳۱ — پنجرهٔ نمودار ۶ ماه شمسی: از اولِ ماهِ ۶ ماه پیش (برای شمول
  // ماهِ جاری، برش نهایی slice(-6) همان رفتار قبلی را می‌دهد)
  const nowParts = getJalaliParts(new Date())
  const startJm = nowParts.jm - 6 <= 0 ? nowParts.jm + 6 : nowParts.jm - 6
  const startJy = nowParts.jm <= 6 ? nowParts.jy - 1 : nowParts.jy
  const sixMonthsAgoJalali = jalaliToDate(startJy, startJm, 1)
  // پایان ماه شمسی = نیمه‌شبِ روز اولِ ماه شمسی بعدی — setMonth گرم‌شمسی
  // مرز ماه را جابه‌جا می‌کند و جلساتِ روز مرزی را دوبل/جاافتاده می‌شمارد.
  const { jy, jm } = getJalaliParts(new Date())
  // دور ۷۰ — برشِ نیمه‌شب از مرجعِ واحدِ tz: در محیطِ تولید (تهران) بایت‌به‌بایت
  // همان مرزِ قبلی؛ در سرورِ UTC خطای ۳:۳۰ِ مرزِ ماه حذف می‌شود (قفل در تستِ دور ۷۰).
  const monthEnd = tehranMidnight(jm === 12 ? jalaliToDate(jy + 1, 1, 1) : jalaliToDate(jy, jm + 1, 1))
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
    // دور ۳۱ (مرحلهٔ ۲۶ ممیزی) — قبلاً take:500 بود: ماه‌های سنگین (بیش از
    // ۵۰۰ پرداخت) از چارت می‌افتادند و slice(-6) ماه‌های خالی می‌ساخت.
    // اکنون پنجرهٔ ۷ ماه شمسیِ اخیر صریح است و هیچ ردیفی گم نمی‌شود.
    db.payment.findMany({
      where: {
        status: 'approved',
        paidAt: { gte: sixMonthsAgoJalali, not: null },
        ...(teacherId ? { teacherId } : {}),
      },
      select: { amount: true, paidAt: true },
      orderBy: { paidAt: 'desc' },
    }),
    db.session.findMany({
      where: {
        status: { in: ['held', 'makeup'] },
        date: { gte: monthStart, lt: monthEnd },
        ...(teacherId ? { student: { teacherId } } : {}),
      },
      select: { durationMin: true },
    }),
    // دور ۳۱ (مرحلهٔ ۲۶ ممیزی) — هزینه‌ها هم مثل درآمد از پنجرهٔ ۷ ماه شمسیِ
    // اخیر می‌آیند؛ take:500 قبلی ماه‌های سنگین را از چارت می‌انداخت.
    db.expense.findMany({
      where: { spentAt: { gte: sixMonthsAgoJalali }, ...(teacherId ? { teacherId } : {}) },
      select: { amount: true, spentAt: true },
      orderBy: { spentAt: 'desc' },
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
