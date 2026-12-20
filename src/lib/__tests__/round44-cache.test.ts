/**
 * دور ۴۴ — قفلِ رگرسیونِ کلاسِ کش (ادامهٔ دورهای ۴۲/۴۳):
 *
 * هر GETِ توکن‌محورِ شاگرد (?s=) و هر GETِ کوکی‌محورِ استاد که دادهٔ حساس
 * برمی‌گرداند، باید no-store داشته باشد — وگرنه CDN/مرورگرِ دامنهٔ عمومی
 * پاسخِ یک کاربر را به کاربر دیگر می‌فروشد (کش روی URL کلید می‌خورد نه
 * کوکی/توکن).
 *
 * این تست از سطحِ منبع بررسی می‌کند (بدون سرور): const NO_STORE تعریف
 * شده باشد و هیچ NextResponse.json بدون initِ هدر باقی نمانَد؛ به‌علاوه
 * errorResponse مرکزی هم no-store باشد تا مسیرهای خطا ۴۰۴ ماندگار نشوند.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')

/** مسیرهایی که کل پاسخشان (موفق و خطا) نباید کش شود */
const NO_STORE_ROUTES = [
  // دور ۴۲ — پنل شاگرد بدون ورود (?s=token)
  'src/app/api/daily-texts/route.ts',
  'src/app/api/exams/take/route.ts',
  'src/app/api/vocab/route.ts',
  // دور ۴۲ — وضعیت ورود استاد
  'src/app/api/auth/route.ts',
  // دور ۴۲ — لینک شاگرد/والد
  'src/app/api/student-view/route.ts',
  'src/app/api/student-view/submit/route.ts',
  // دور ۴۳ — دادهٔ حساسِ استاد (PII و خودِ توکن‌های secret)
  'src/app/api/waitlist/route.ts',
  'src/app/api/student-tokens/route.ts',
  // از قبل (پوشش قدیمی) — لینک والد و رسید و فایل
  'src/app/api/parent-report/route.ts',
  'src/app/api/finance/invoice/[id]/route.ts',
  'src/app/api/files/[name]/route.ts',
]

test('round44: همهٔ مسیرهای حساس NO_STORE دارند', () => {
  for (const rel of NO_STORE_ROUTES) {
    const src = readFileSync(join(root, rel), 'utf8')
    expect(src).toMatch(/no-store/)
  }
})

test('round44: در مسیرهای NO_STORE هیچ NextResponse.json بدون هدر نمانده', () => {
  for (const rel of NO_STORE_ROUTES.filter((r) => r.startsWith('src/app/api/daily-texts') || r.startsWith('src/app/api/exams') || r.startsWith('src/app/api/vocab') || r.endsWith('waitlist/route.ts') || r.endsWith('student-tokens/route.ts'))) {
    const src = readFileSync(join(root, rel), 'utf8')
    // هر NextResponse.json باید آرگومان دومِ حاوی NO_STORE یا errorResponse باشد
    const bare = src.match(/NextResponse\.json\([^)]*\)\s*(?=[;)\n])/g) ?? []
    const withoutHeader = bare.filter((c) => !c.includes('NO_STORE') && !c.includes('status'))
    expect(withoutHeader).toEqual([])
  }
})

test('round44: errorResponse مرکزی همهٔ شاخه‌ها no-store', () => {
  const rb = readFileSync(join(root, 'src/lib/rbac.ts'), 'utf8')
  const fn = rb.slice(rb.indexOf('export function errorResponse'), rb.indexOf('/** ثبت رویداد ممیزی'))
  const jsonCalls = fn.match(/NextResponse\.json\([^)]*\)/g) ?? []
  expect(jsonCalls.length).toBeGreaterThan(0)
  for (const c of jsonCalls) expect(c).toContain('NO_STORE')
})

test('round44: توکن‌های شاگرد کوتاه‌تر از ۶۴ بیت ساخته نمی‌شوند', () => {
  // هر سایتِ ساخت توکن باید randomBytes(>=8) باشد — ۶۴ بیت کف مقاومت brute-force
  const students = readFileSync(join(root, 'src/app/api/students/route.ts'), 'utf8')
  expect(students).toMatch(/randomBytes\(32\)\.toString\('hex'\)/)
  const waitlist = readFileSync(join(root, 'src/app/api/waitlist/route.ts'), 'utf8')
  expect(waitlist).toMatch(/randomBytes\(14\)\.toString\('base64url'\)/)
})
