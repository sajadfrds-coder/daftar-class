/**
 * دور ۷۵ — جاروبِ setHoursها (شاهد ۲۰۲۶-۱۲-۲۶)
 *
 * پس‌زمینه: شش فایلِ سمتِ سرور هنوز مرزهای روز/ساعت را با ساعتِ محلیِ پروسه
 * می‌ساختند (setHours/setDate/getFullYear). روی dev/CI که TZ=Asia/Tehran است
 * رفتار «به‌قصد» درست دیده می‌شود؛ ولی روی هر سرورِ UTC:
 *  - nextOccurrence: «شنبهٔ ۹ صبح» عملاً جمعهٔ ۹ UTC (۱۲:۳۰ تهران) می‌شد —
 *    setDate روی تقویمِ UTC روز را عقب می‌زد؛ نه فقط ساعت، روزِ هفته هم
 *    اشتباه بود (کاندیدِ سندِ دور ۷۴: scheduler.ts:47,75,108).
 *  - پنجره‌های dedup/scanDay/هفته‌های داشبورد: «نیمه‌شبِ محلی» روی UTC یعنی
 *    ۳:۳۰ بامدادِ تهران؛ هرچه در ۰۰:۰۰–۰۳:۳۰ تهران رخ دهد به روزِ قبل
 *    می‌افتاد (analytics-dashboard.ts:258، schedule-conflicts.ts:125,218،
 *    advanced-reminders.ts:280).
 *  - کلیدِ نقشهٔ حرارتی (analytics.ts:124): فعالیت‌های ۰۰:۰۰–۰۳:۳۰ تهران
 *    روی UTC روزِ قبل شمرده می‌شدند.
 *  - seed.ts:12,19: دیتای demo روی سرورِ UTC ساعتِ محلیِ سرور را می‌گرفت.
 *
 * قفل‌ها:
 *  ۱) هم‌ارزیِ فرمول‌ها — روی فرایندِ تهران‌محور (محیطِ استانداردِ dev/CI)،
 *     فرمولِ قدیمیِ setHours/setDate و فرمولِ تازهٔ tehranInstant در ۵۷۶
 *     نقطه (۴ روزِ عبوری از مرزِ سال/ماه × ۲۴ ساعت × ۶ دقیقه) یکسان‌اند —
 *     یعنی روی dev/CI هیچ رفتاری عوض نشده؛ مستقل‌سازی فقط برای سرورِ UTC است.
 *  ۲) رفتاریِ مستقل از TZ — نقشهٔ حرارتیِ جلسهٔ ۰۰:۳۰ تهران در همان روزِ
 *     دیوارِ تهران می‌افتد، نه روزِ قبل.
 *  ۳) رفتاریِ DB — تکلیفِ تکرارشونده: occurrence ۹:۰۰ و مهلت ۲۳:۵۹ دیوارِ
 *     تهران (سه‌شنبه = شنبه + ۳) و یک‌بارمصرفی؛ پنجرهٔ روزِ scanDay از
 *     نیمه‌شبِ تهران (جلسهٔ ۰۰:۳۰ در روزِ خودش)؛ پیشنهادهای suggest همگی
 *     ساعتِ دیوارِ تهران از مجموعهٔ {۹،۱۱،۱۴،۱۶،۱۸،۲۰}.
 *  ۴) رفتاریِ DB — هفته‌های داشبورد نیمه‌شبِ دقیقِ تهران با فاصلهٔ ۷×۲۴h و
 *     برچسب‌های ۶ ماهِ روند = ۶ ماهِ تقویمیِ دیوارِ تهران.
 *  ۵) گاردِ منبع — در شش فایلِ جاروب‌شده هیچ setHours(/setDate( نمانده و
 *     الگوهای تازهٔ tehranInstant حاضرند. نماهای سمتِ کلاینت (وقتِ مرورگرِ
 *     کاربر — برای کاربرِ ایرانی همان دیوارِ تهران؛ تحمیلِ Asia/Tehran در
 *     مرورگر برای کاربرِ مسافر بدتر است) عمداً دست‌نخورده می‌مانند و فقط
 *     شمرده/سند می‌شوند — همان تصمیمی که سندِ دور ۷۴ خواسته بود.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect, beforeAll } from 'bun:test'
import { tehranInstant, tehranParts, tehranDayKey, SESSION_WALL_HOUR_CANDIDATES } from '@/lib/tz'
import { persianWeekStart, persianWeekdayIndex } from '@/lib/jalali'
import { activityHeatmap } from '../analytics'
import { clearDashboardCache, getAnalyticsDashboard } from '../analytics-dashboard'
import { scanDayConflicts, suggestAlternativeTimes } from '../schedule-conflicts'
import { ensureRecurringTasks } from '../scheduler'
import { db, schemaReady } from '../db'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

// دور ۴۰ — هیچ کوئری DB قبل از اتمام مهاجرتِ خودکار
beforeAll(async () => {
  await schemaReady
})

// ————— ۱) هم‌ارزیِ فرمول‌ها — ۵۷۶ نقطه با مرزِ سال/ماه داخلِ شبکه —————

test('round75: فرمولِ tehranInstant هم‌ارزِ فرمولِ قدیمیِ setHours/setDate روی فرایندِ تهران (۵۷۶ نقطه، مرزِ سال)', () => {
  for (let day = 0; day < 4; day++) {
    for (let h = 0; h < 24; h++) {
      for (const min of [0, 10, 20, 30, 40, 50]) {
        const t = new Date(Date.UTC(2026, 11, 31 + day, h, min, 21))
        const p = tehranParts(t)

        // نیمه‌شبِ روز (پنجرهٔ dedup/scanDay/شروعِ هفته)
        const legacyMidnight = new Date(t)
        legacyMidnight.setHours(0, 0, 0, 0)
        expect(legacyMidnight.getTime()).toBe(tehranInstant(p.y, p.m, p.d).getTime())

        // نیمه‌شبِ فردا
        const legacyNext = new Date(t)
        legacyNext.setDate(legacyNext.getDate() + 1)
        legacyNext.setHours(0, 0, 0, 0)
        expect(legacyNext.getTime()).toBe(tehranInstant(p.y, p.m, p.d + 1).getTime())

        // وقوع ۹:۰۰ (dayOffset صفر و سه)
        for (const off of [0, 3]) {
          const legacyOcc = new Date(t)
          legacyOcc.setDate(legacyOcc.getDate() + off)
          legacyOcc.setHours(9, 0, 0, 0)
          expect(legacyOcc.getTime()).toBe(tehranInstant(p.y, p.m, p.d + off, 9, 0, 0).getTime())
        }

        // مهلت ۲۳:۵۹ سه روز بعد
        const legacyDue = new Date(t)
        legacyDue.setDate(legacyDue.getDate() + 3)
        legacyDue.setHours(23, 59, 0, 0)
        expect(legacyDue.getTime()).toBe(tehranInstant(p.y, p.m, p.d + 3, 23, 59, 0).getTime())

        // ساعت‌های پیشنهاد/جبران
        for (const hour of [9, 11, 20]) {
          const legacySlot = new Date(t)
          legacySlot.setHours(hour, 0, 0, 0)
          expect(legacySlot.getTime()).toBe(tehranInstant(p.y, p.m, p.d, hour, 0, 0).getTime())
        }

        // بذرِ demo: دو روزِ قبل، ساعت ۱۷
        const legacySeed = new Date(t)
        legacySeed.setDate(legacySeed.getDate() - 2)
        legacySeed.setHours(17, 0, 0, 0)
        expect(legacySeed.getTime()).toBe(tehranInstant(p.y, p.m, p.d - 2, 17, 0, 0).getTime())
      }
    }
  }
})

// ————— ۲) رفتاریِ مستقل از TZ: نقشهٔ حرارتی در پنجرهٔ خطرناکِ ۰۰:۰۰–۰۳:۳۰ —————

test('round75: نقشهٔ حرارتی — جلسهٔ ۰۰:۳۰ تهران در همان روزِ دیوار می‌افتد، نه روزِ قبل', () => {
  const p = tehranParts(new Date())
  const today0030 = tehranInstant(p.y, p.m, p.d, 0, 30, 0)
  const heat = activityHeatmap([], [{ date: today0030.toISOString(), status: 'held' }], 8)

  const hit = heat.find((x) => x.date === tehranDayKey(today0030))
  expect(hit?.count).toBe(1)

  // رگرسیونِ UTC: روزِ قبلِ دیوارِ تهران نباید شمرده شود
  const prev = heat.find((x) => x.date === tehranDayKey(tehranInstant(p.y, p.m, p.d - 1)))
  expect(prev?.count ?? 0).toBe(0)

  // آخرین خانه امروزِ دیوار است و ۸ کلیدِ یکتا (روزهای پیوسته)
  expect(heat[heat.length - 1].date).toBe(tehranDayKey(new Date()))
  expect(new Set(heat.map((x) => x.date)).size).toBe(8)
})

// ————— ۳) رفتاریِ DB: تکرارشوندهٔ هفتگی —————

const SCHED_SID = 'test-round75-sched-student'
const SCHED_MASTER = 'test-round75-sched-master'

test('round75: تکرارشوندهٔ هفتگی — occurrence ۹:۰۰ و مهلت ۲۳:۵۹ دیوارِ تهران؛ یک‌بارمصرف', async () => {
  // پاک‌سازیِ دفاعی اگر اجروی قبلی نیمه‌کاره مانده باشد
  await db.task.deleteMany({ where: { parentTaskId: SCHED_MASTER } })
  await db.task.deleteMany({ where: { id: SCHED_MASTER } })
  await db.setting.deleteMany({ where: { key: { startsWith: `recurring:${SCHED_MASTER}:` } } })
  await db.student.deleteMany({ where: { id: SCHED_SID } })

  await db.student.create({ data: { id: SCHED_SID, name: 'شاگردِ دور ۷۵', token: 'test-round75-token' } })
  await db.task.create({
    data: {
      id: SCHED_MASTER,
      studentId: SCHED_SID,
      title: 'تمرین هفتگیِ دور ۷۵',
      recurring: true,
      recurringWeekday: 0, // شنبه
      recurringDueDays: 3,
      items: { create: [{ text: 'خواندنِ درس', order: 1 }] },
    },
  })

  try {
    await ensureRecurringTasks()

    // انتظار دقیقاً از فرمولِ مرجع: شنبهٔ این هفته (یا هفتهٔ بعد اگر شنبه گذشته)
    const wp = tehranParts(persianWeekStart(new Date()))
    const todayIdx = persianWeekdayIndex(new Date())
    const dayOffset = 0 < todayIdx ? 7 : 0
    const expectedDue = tehranInstant(wp.y, wp.m, wp.d + dayOffset + 3, 23, 59, 0)

    const child = await db.task.findFirst({
      where: { parentTaskId: SCHED_MASTER },
      orderBy: { createdAt: 'asc' },
    })
    expect(child).not.toBeNull()
    const dueMs = child!.dueDate!.getTime()
    // پنجرهٔ مسابقهٔ نیمه‌شب (عبورِ هفته بین دو new Date) عملاً ناممکن است؛
    // برای هرگز-لرزان‌بودن، پرشِ ۷روزهٔ همان فرمول هم پذیرفته می‌شود
    expect([dueMs, dueMs - 7 * 24 * 3600_000]).toContain(expectedDue.getTime())

    const dp = tehranParts(child!.dueDate!)
    expect(dp.h).toBe(23)
    expect(dp.min).toBe(59)
    expect(dp.weekday).toBe(2) // سه‌شنبه = شنبه + ۳ روز

    // یک‌بارمصرف: اجرای دوباره نباید نسخهٔ دوم بسازد
    await ensureRecurringTasks()
    const count = await db.task.count({ where: { parentTaskId: SCHED_MASTER } })
    expect(count).toBe(1)
  } finally {
    await db.task.deleteMany({ where: { parentTaskId: SCHED_MASTER } })
    await db.task.deleteMany({ where: { id: SCHED_MASTER } })
    await db.setting.deleteMany({ where: { key: { startsWith: `recurring:${SCHED_MASTER}:` } } })
    await db.student.deleteMany({ where: { id: SCHED_SID } })
  }
})

// ————— ۴) رفتاریِ DB: داشبورد تحلیلی —————

test('round75: داشبورد — هفته‌ها نیمه‌شبِ دقیقِ تهران با فاصلهٔ ۷×۲۴h؛ روند = ۶ ماهِ تقویمیِ تهران', async () => {
  clearDashboardCache()
  const dash = await getAnalyticsDashboard()
  const p = tehranParts(new Date())

  expect(dash.weeklyActivity.length).toBe(8)
  for (const w of dash.weeklyActivity) {
    const wp = tehranParts(new Date(w.weekStart))
    expect(wp.h).toBe(0)
    expect(wp.min).toBe(0)
    expect(wp.sec).toBe(0)
  }
  for (let i = 1; i < dash.weeklyActivity.length; i++) {
    const prev = new Date(dash.weeklyActivity[i - 1].weekStart).getTime()
    const cur = new Date(dash.weeklyActivity[i].weekStart).getTime()
    expect(cur - prev).toBe(7 * 24 * 3600_000)
  }
  // تازه‌ترین هفته = نیمه‌شبِ (امروز − ۶ روز) دیوارِ تهران
  const newest = new Date(dash.weeklyActivity[dash.weeklyActivity.length - 1].weekStart)
  expect(newest.getTime()).toBe(tehranInstant(p.y, p.m, p.d - 6).getTime())

  // روند: ۶ ماهِ اخیرِ تقویمیِ دیوارِ تهران (ماهِ صفر/منفی خودش نرمال می‌شود)
  expect(dash.progressTrends.length).toBe(6)
  for (let i = 0; i < 6; i++) {
    const back = 5 - i // اندیسِ ۰ = قدیمی‌ترین
    const mp = tehranParts(tehranInstant(p.y, p.m - back, 1))
    expect(dash.progressTrends[i].month).toBe(`${mp.y}-${String(mp.m).padStart(2, '0')}`)
  }
})

// ————— ۵) رفتاریِ DB: پنجرهٔ روزِ تداخل در پنجرهٔ خطرناکِ ۰۰:۰۰–۰۳:۳۰ —————

const SCAN_SID = 'test-round75-scan-student'
const SCAN_S1 = 'test-round75-scan-s1'
const SCAN_S2 = 'test-round75-scan-s2'

test('round75: scanDayConflicts — جلسهٔ ۰۰:۳۰ تهران در روزِ خودش اسکن می‌شود، نه روزِ قبل', async () => {
  await db.session.deleteMany({ where: { id: { in: [SCAN_S1, SCAN_S2] } } })
  await db.student.deleteMany({ where: { id: SCAN_SID } })
  await db.student.create({ data: { id: SCAN_SID, name: 'اسکنِ دور ۷۵', token: 'test-round75-scan' } })
  // دو جلسهٔ هم‌پوشانِ همان شاگرد در ۱۵ ژانویهٔ ۲۰۲۷ — ۰۰:۳۰ و ۰۱:۰۰ دیوارِ تهران
  await db.session.create({
    data: { id: SCAN_S1, studentId: SCAN_SID, date: tehranInstant(2027, 0, 15, 0, 30, 0), durationMin: 60, topics: 'دور ۷۵' },
  })
  await db.session.create({
    data: { id: SCAN_S2, studentId: SCAN_SID, date: tehranInstant(2027, 0, 15, 1, 0, 0), durationMin: 60, topics: 'دور ۷۵' },
  })

  try {
    const day15 = await scanDayConflicts(tehranInstant(2027, 0, 15, 12, 0, 0))
    expect(day15.hasConflict).toBe(true)
    expect(day15.conflicts.map((c) => c.sessionId)).toContain(SCAN_S2)

    const day16 = await scanDayConflicts(tehranInstant(2027, 0, 16, 12, 0, 0))
    expect(day16.conflicts.map((c) => c.sessionId)).not.toContain(SCAN_S2)
  } finally {
    await db.session.deleteMany({ where: { id: { in: [SCAN_S1, SCAN_S2] } } })
    await db.student.deleteMany({ where: { id: SCAN_SID } })
  }
})

// ————— ۶) رفتاریِ DB: پیشنهادهای زمان جایگزین —————

const SUGG_SID = 'test-round75-sugg-student'

test('round75: suggestAlternativeTimes — همهٔ پیشنهادها ساعتِ دیوارِ تهران از {۹،۱۱،۱۴،۱۶،۱۸،۲۰} روی روزهای ±۳', async () => {
  await db.student.deleteMany({ where: { id: SUGG_SID } })
  await db.student.create({ data: { id: SUGG_SID, name: 'پیشنهادِ دور ۷۵', token: 'test-round75-sugg' } })

  try {
    const original = tehranInstant(2027, 1, 10, 10, 30, 0) // ۱۰ فوریهٔ ۲۰۲۷ — آینده، بدون جلسه
    const allowed = new Set<number>()
    for (const k of [-3, -2, -1, 1, 2, 3]) {
      const op = tehranParts(new Date(original.getTime() + k * 24 * 3600_000))
      allowed.add(tehranInstant(op.y, op.m, op.d).getTime())
    }

    const sugg = await suggestAlternativeTimes(SUGG_SID, original, 60)
    expect(sugg.length).toBeGreaterThan(0)
    expect(sugg.length).toBeLessThanOrEqual(10)
    for (const s of sugg) {
      const sp = tehranParts(s)
      expect(SESSION_WALL_HOUR_CANDIDATES).toContain(sp.h) // دور ۷۶ — مرجعِ واحد به‌جای آرایهٔ محلی
      expect(sp.min).toBe(0)
      expect(sp.sec).toBe(0)
      expect(allowed.has(tehranInstant(sp.y, sp.m, sp.d).getTime())).toBe(true)
    }
  } finally {
    await db.student.deleteMany({ where: { id: SUGG_SID } })
  }
})

// ————— ۷) گاردهای منبع — بازگشتِ باگ قرمز می‌شود —————

test('round75: گاردِ منبع — شش فایلِ سروری جاروب‌شده؛ هیچ setHours(/setDate( نمانده؛ الگوهای تازه حاضرند', () => {
  const sched = read('src/lib/scheduler.ts')
  expect(sched).not.toContain('setHours(')
  expect(sched).not.toContain('setDate(')
  expect(sched).toContain('return tehranInstant(wp.y, wp.m, wp.d + dayOffset, 9, 0, 0)')
  expect(sched).toContain('const dueFrom = tehranInstant(op.y, op.m, op.d + dueDays)')
  expect(sched).toContain('const dueTo = tehranInstant(op.y, op.m, op.d + dueDays + 1)')
  expect(sched).toContain('const due = tehranInstant(op.y, op.m, op.d + dueDays, 23, 59, 0)')

  const analytics = read('src/lib/analytics.ts')
  expect(analytics).not.toContain('setHours(')
  expect(analytics).toContain('return tehranDayKey(d)')
  expect(analytics).toContain("import { tehranDayKey } from '@/lib/tz'")

  const dash = read('src/lib/analytics-dashboard.ts')
  expect(dash).not.toContain('setHours(')
  expect(dash).not.toContain('getFullYear')
  expect(dash).not.toContain('getMonth')
  expect(dash).toContain('const monthStart = tehranInstant(tp.y, tp.m, 1)')
  expect(dash).toContain('const weekStart = tehranInstant(tp.y, tp.m, tp.d - (i * 7 + 6))')
  expect(dash).toContain('const mp = tehranParts(monthDate)')
  expect(dash).toContain("import { tehranInstant, tehranParts } from '@/lib/tz'")

  const conflicts = read('src/lib/schedule-conflicts.ts')
  expect(conflicts).not.toContain('setHours(')
  expect(conflicts).not.toContain('setDate(')
  expect(conflicts).toContain('const dayStart = tehranInstant(p.y, p.m, p.d)')
  // دور ۷۶ — قفل با همان نیت به‌روز شد: کاندیدها از مرجعِ واحد، نه آرایهٔ محلی
  expect(conflicts).toContain('for (const candidate of tehranWallHourCandidates(day, now))')
  expect(conflicts).not.toContain('const hours = [9, 11, 14, 16, 18, 20]')
  expect(conflicts).toContain("import { tehranInstant, tehranParts, tehranWallHourCandidates } from '@/lib/tz'")

  const adv = read('src/lib/advanced-reminders.ts')
  expect(adv).not.toContain('setHours(')
  // دور ۷۶ — قفل با همان نیت به‌روز شد
  expect(adv).toContain('for (const candidate of tehranWallHourCandidates(day, now))')
  expect(adv).not.toContain('const hours = [9, 11, 14, 16, 18, 20]')

  const seed = read('src/lib/seed.ts')
  expect(seed).not.toContain('setHours(')
  expect(seed).not.toContain('setDate(')
  expect(seed).toContain('return tehranInstant(p.y, p.m, p.d - n, hour, 0, 0)')
  expect(seed).toContain('return tehranInstant(p.y, p.m, p.d + n, hour, 0, 0)')
  expect(seed).toContain("import { tehranInstant, tehranParts } from '@/lib/tz'")
})

test('round75: نماهای سمتِ کلاینت — وقتِ مرورگرِ کاربر عمداً دست‌نخورده؛ فقط شمرده و سند می‌شوند', () => {
  // تصمیمِ مستندشده (کاندیدِ سندِ دور ۷۴): این setHoursها روی «مرورگرِ» کاربر
  // اجرا می‌شوند — برای کاربرِ ایرانی ساعتِ محلی همان دیوارِ تهران است و
  // تحمیلِ Asia/Tehran در مرورگر، کاربرِ مسافر را به ساعتِ اشتباه می‌اندازد.
  // فقط می‌شماریم تا هر تغییرِ آگاهانه سند شود.
  const count = (rel: string): number => (read(rel).match(/setHours\(/g) || []).length
  expect(count('src/components/teacher/analytics-view.tsx')).toBe(1)
  expect(count('src/components/parent-view.tsx')).toBe(2)
  expect(count('src/components/teacher/schedule-view.tsx')).toBe(2)
})
