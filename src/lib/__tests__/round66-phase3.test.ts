/**
 * دور ۶۶ — «فاز ۳ نقشهٔ ۱۰۰ کامل» (اقلام ۲۱/۲۴/۲۵/۲۶/۲۸/۳۰)
 *
 *  قفل‌ها:
 *   ۱) رفتاری — errorResponse مرکزی: HttpError→کد خودش؛ P2002→409؛ fallback
 *      فارسی مسیر؛ extra هم‌نشین؛ logApiError خطِ JSON ساخت‌یافته.
 *   ۲) سورس — محدودهٔ دادهٔ نقش‌ها (مرحلهٔ ۲۶): داشبورد تحلیلی و ریزش فقط
 *      شاگردهای استادِ غیرمالک؛ کش بر دامنه.
 *   ۳) سورس — N+1 (مرحلهٔ ۲۵): نمرات/تحویل‌ها دسته‌ای در ریزش؛ حضورِ همهٔ
 *      شاگردها یک پرس‌وجو در گزارش استاد؛ حلقهٔ per-level حذف در داشبورد.
 *   ۴) سورس — پیام خام و شکل 401 (مراحل ۲۱/۲۴/۲۸): هیچ «error: e.message خام»
 *      در مسیرها؛ 401 استاندارد با loginRequired.
 *   ۵) سورس — BACKUP_DIR دنبال مسیر دیتابیس (شاهد ۲۰۲۶-۱۲-۲۳) نه cwd.
 */
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import { HttpError, errorResponse, logApiError } from '../rbac'

const root = join(import.meta.dir, '..', '..', '..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')

// ————————— ۱) رفتاری: دروازهٔ خطا —————————

test('round66: errorResponse — HttpError با کد وضعیتِ خودش و no-store', async () => {
  const res = errorResponse(new HttpError(404, 'شاگرد پیدا نشد'))
  expect(res.status).toBe(404)
  const body = await res.json()
  expect(body.error).toBe('شاگرد پیدا نشد')
  expect(res.headers.get('cache-control')).toContain('no-store')
})

test('round66: errorResponse — نگاشت پرایسما (P2002→409 / P2025→404) و fallback فارسی مسیر', async () => {
  expect(errorResponse({ code: 'P2002' } as never).status).toBe(409)
  expect(errorResponse({ code: 'P2025' } as never).status).toBe(404)
  const res = errorResponse(new Error('boom'), { fallback: 'خطا در تحلیل داده‌ها' })
  expect(res.status).toBe(500)
  const body = await res.json()
  expect(body.error).toBe('خطا در تحلیل داده‌ها')
  // بدون fallback → پیام استاندارد
  expect((await (errorResponse(new Error('x')) as Response).json()).error).toBe('خطای داخلی سرور')
})

test('round66: errorResponse — extra هم‌نشین برای مسیرهای سینک (ok:false)', async () => {
  const res = errorResponse(new Error('x'), { scope: 'GET /api/sync/status', extra: { ok: false } })
  const body = await res.json()
  expect(body.ok).toBe(false)
  expect(body.error).toBe('خطای داخلی سرور')
})

test('round66: logApiError — یک خطِ ساخت‌یافتهٔ JSON با scope و کد پرایسما', () => {
  const captured: string[] = []
  const orig = console.error
  console.error = (...args: unknown[]) => {
    captured.push(args.map(String).join(' '))
  }
  try {
    logApiError('GET /api/analytics', Object.assign(new Error('boom-66'), { code: 'P2002' }))
  } finally {
    console.error = orig
  }
  expect(captured.length).toBe(1)
  expect(captured[0]).toContain('[api-error]')
  expect(captured[0]).toContain('"scope":"GET /api/analytics"')
  expect(captured[0]).toContain('"code":"P2002"')
  expect(captured[0]).toContain('"err":"boom-66"')
})

// ————————— ۲) سورس: محدودهٔ دادهٔ نقش‌ها (مرحلهٔ ۲۶) —————————

test('round66: داشبورد تحلیلی و ریزش به دامنهٔ استاد سیم‌کشی شده‌اند', () => {
  const dash = read('src/lib/analytics-dashboard.ts')
  expect(dash).toContain('export interface DashboardScope')
  expect(dash).toContain('getAnalyticsDashboard(scope?: DashboardScope)')
  expect(dash).toContain('const sf = tid ? { teacherId: tid } : {}')
  expect(dash).toContain('dashboardCache.get(cacheKey)')
  expect(dash).toContain("const cacheKey = scope?.teacherId || 'all'")
  const drop = read('src/lib/dropout-predictor.ts')
  expect(drop).toContain('export interface DropoutScope')
  expect(drop).toContain('predictDropout(scope?: DropoutScope)')
  expect(drop).toContain('dropoutCache.get(cacheKey)')
})

test('round66: مسیرهای تحلیلی — غیرمالک فقط شاگردهای خودش؛ مالک همه', () => {
  const dashRoute = read('src/app/api/analytics-dashboard/route.ts')
  expect(dashRoute).toContain("teacherId: ctx.role === 'owner' ? null : ctx.id")
  const dropRoute = read('src/app/api/dropout-predictor/route.ts')
  expect(dropRoute).toContain("teacherId: ctx.role === 'owner' ? null : ctx.id")
})

// ————————— ۳) سورس: N+1 (مرحلهٔ ۲۵) —————————

test('round66: ریزش — نمرات و آخرین تحویل «دسته‌ای»؛ حلقهٔ شاگران بدون await db', () => {
  const drop = read('src/lib/dropout-predictor.ts')
  expect(drop).toContain('studentId: { in: ids }')
  expect(drop).toContain('taskId: { in: [...taskIdToStudent.keys()] }')
  const loopStart = drop.indexOf('for (const student of students)')
  const loopEnd = drop.indexOf('results.sort', loopStart)
  expect(loopStart).toBeGreaterThan(-1)
  expect(loopEnd).toBeGreaterThan(loopStart)
  const loopBody = drop.slice(loopStart, loopEnd)
  expect(loopBody).not.toContain('await db.')
})

test('round66: گزارش استاد — حضور همهٔ شاگردها با یک پرس‌وجوی دسته‌ای', () => {
  const rep = read('src/lib/teacher-report.ts')
  expect(rep).toContain('async function attendanceStatsBatch')
  expect(rep).not.toContain('async function attendanceStatsFor')
  expect(rep).toContain('attRatesRisk.get(s.id)')
  expect(rep).toContain('attRatesTop.get(s.id) ?? 0')
})

test('round66: داشبورد — حلقهٔ per-level حذف؛ یک findMany واحد', () => {
  const dash = read('src/lib/analytics-dashboard.ts')
  expect(dash).not.toContain('for (const lvl of levels)')
  expect(dash).not.toContain('groupBy')
  expect(dash).toContain('const levelRows = await db.student.findMany')
})

// ————————— ۴) سورس: استاندارد خطا (مراحل ۲۱/۲۴/۲۸) —————————

test('round66: هیچ مسیری «error: e.message خام» به کاربر نمی‌دهد (جز egress-check تشخیصی)', () => {
  const offenders: string[] = []
  const walk = (dir: string) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, ent.name)
      if (ent.isDirectory()) walk(p)
      else if (ent.name === 'route.ts') {
        const src = readFileSync(p, 'utf8')
        if (src.includes('error: e instanceof Error ? e.message') && !p.endsWith('egress-check/route.ts')) {
          offenders.push(p)
        }
      }
    }
  }
  walk(join(root, 'src/app/api'))
  expect(offenders).toEqual([])
})

test('round66: مسیرهای سینک شکل ok:false را حفظ کردند + scope دارند', () => {
  const syncStatus = read('src/app/api/sync/status/route.ts')
  expect(syncStatus).toContain("errorResponse(e, { scope: 'GET /api/sync/status', extra: { ok: false } })")
  const syncPush = read('src/app/api/sync/push/route.ts')
  expect(syncPush).toContain("errorResponse(e, { scope: 'POST /api/sync/push', extra: { ok: false } })")
})

test('round66: مسیرهای تحلیلی از errorResponse با fallback فارسی خودشان', () => {
  const an = read('src/app/api/analytics/route.ts')
  expect(an).toContain("errorResponse(e, { scope: 'GET /api/analytics', fallback: 'خطا در تحلیل داده‌ها' })")
  const rc = read('src/app/api/report-card/route.ts')
  expect(rc).toContain("errorResponse(e, { scope: 'GET /api/report-card', fallback: 'خطا در ساخت کارنامه' })")
})

test('round66: 401 استاندارد — همان پیام و loginRequired در همه‌جا', () => {
  const rb = read('src/lib/rbac.ts')
  expect(rb).toContain("error: 'برای این کار باید وارد شوی', loginRequired: true")
  const rc = read('src/app/api/report-card/route.ts')
  expect(rc).toContain("error: 'برای این کار باید وارد شوی', loginRequired: true")
})

// ————————— ۵) سورس: BACKUP_DIR (شاهد ۲۰۲۶-۱۲-۲۳) —————————

test('round66: BACKUP_DIR دنبال مسیر دیتابیس می‌رود نه cwdِ بیلدآرتیفکت', () => {
  const ab = read('src/lib/autobackup.ts')
  expect(ab).toContain("path.join(path.dirname(databaseFilePath()), 'backups')")
  expect(ab).not.toContain("process.cwd(), 'db', 'backups'")
})
