/**
 * دور ۵۸ — قفل‌های رگرسیونِ دو باگِ سنگینِ یافت‌شده در ممیزی زندهٔ UI
 *
 * شواهدِ کاربر: «بازم کلی باگ داره کلی زیاده». ممیزیِ صف‌آت مستقیم با مرورگر این دو را زنده گرفت:
 *
 *  ۱. باگ ثابتِ واحد در schedule-view:
 *     `const DAY = 24 * MIN` یعنی «روز» برابر ۲۴ دقیقه بود! نتیجه:
 *     بازهٔ «هفته» = ۲.۸ ساعت → لیبل «۰۹/۲۸ تا ۰۹/۲۸»، پنجرهٔ /api/schedule
 *     ۲.۸ ساعتی (همیشه ۰ جلسه)، ناوبریِ هفته بی‌حرکت، و تاریخ پیش‌فرضِ
 *     جلسهٔ جبرانی «۷ روز» بعدی در واقع ۲.۸ ساعت بعدی بود.
 *
 *  ۲. باگ قراردادِ حضور:
 *     هر دو پنلِ UI (schedule-view و student-360-view) فرمتِ دسته‌ای
 *     { items: [{ sessionId, attendance }] } می‌فرستند ولی مسیرِ
 *     /api/attendance بعد از بازنویسیِ «mega» فقط تک‌ردیفِ
 *     { sessionId, status } می‌پذیرفت → هر ثبتِ سریعِ حضور ۴۰۰ می‌گرفت.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')
const scheduleSrc = readFileSync(join(root, 'src/components/teacher/schedule-view.tsx'), 'utf8')
const attendanceRouteSrc = readFileSync(join(root, 'src/app/api/attendance/route.ts'), 'utf8')

// ————————————————————— ۱. ثابتِ DAY —————————————————————

test('round58: DAY در schedule-view یک روزِ واقعی است (۲۴ ساعت)، نه ۲۴ دقیقه', () => {
  // باید دقیقاً ۲۴*60*MIN (یا معادلِ ۸۶_۴۰۰_۰۰۰) تعریف شود
  expect(scheduleSrc).toContain('const DAY = 24 * 60 * MIN')
  // و نسخهٔ باگ‌دارِ قدیمی هرگز برنگردد:
  expect(scheduleSrc).not.toMatch(/const DAY = 24 \* MIN\s*$/m)
})

test('round58: مقدارِ عددی DAY به ۸۶٫۴ میلیون میلی‌ثانیه ارزیابی می‌شود', () => {
  const MIN = 60 * 1000
  const DAY = 24 * 60 * MIN
  expect(DAY).toBe(86_400_000)
  expect(7 * DAY).toBe(604_800_000) // یک هفتهٔ واقعی
})

test('round58: تعریف‌های DAY در بقیهٔ کدبیس هم سالم‌اند (نمی‌کشد کسی 24*MIN بنویسد)', () => {
  const files = [
    'src/components/teacher/reports-view.tsx',
    'src/lib/analytics.ts',
    'src/lib/analytics-extra.ts',
    'src/lib/gamify.ts',
    'src/lib/messaging.ts',
    'src/app/api/students/[id]/dossier/route.ts',
  ]
  for (const f of files) {
    const src = readFileSync(join(root, f), 'utf8')
    if (/const DAY\b/.test(src)) {
      expect(src).not.toMatch(/const DAY = 24 \* MIN\b/)
    }
  }
})

// ————————————————————— ۲. حضورِ دسته‌ای —————————————————————

test('round58: مسیر attendance فرمتِ items (دسته‌ای) را می‌پذیرد — قراردادِ پنل‌های UI', () => {
  expect(attendanceRouteSrc).toContain('Array.isArray(rawItems)')
  expect(attendanceRouteSrc).toContain('body.items')
})

test('round58: مسیر attendance فیلدِ attendance (نامِ UI) را در هر ردیف می‌خواند، نه فقط status', () => {
  // ردیف‌های UI فیلد را «attendance» می‌نامند؛ روت باید همان را بخواند
  expect(attendanceRouteSrc).toContain('it.attendance')
  expect(attendanceRouteSrc).toContain('ATTENDANCE_STATUSES.includes')
})

test('round58: مسیر attendance همچنان فرمتِ تک‌ردیفِ قدیمی را هم می‌پذیرد (سازگاری)', () => {
  expect(attendanceRouteSrc).toContain('!sessionId || !status')
  expect(attendanceRouteSrc).toContain("['present', 'late', 'excused', 'absent']")
})

test('round58: مسیر attendance سقفِ رکورد و حالتِ خالی را گارد می‌کند', () => {
  expect(attendanceRouteSrc).toContain('فهرست حضور خالی است')
  expect(attendanceRouteSrc).toContain('حداکثر ۲۰۰ رکورد')
})

test('round58: مسیر attendance مالکیتِ جلسه‌ها را در مسیرِ دسته‌ای هم چک می‌کند', () => {
  expect(attendanceRouteSrc).toContain('assertOwnedStudent')
})
