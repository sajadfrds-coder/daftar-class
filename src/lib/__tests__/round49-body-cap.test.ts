/**
 * دور ۴۹ — قفلِ سقفِ بدنهٔ JSON در مسیرهای API:
 *
 * App Router سقف بدنه ندارد؛ request.json() خام بدنهٔ چندصد-مگابایتی را
 * کامل می‌خواند و حافظه را منفجر می‌کند. حالا همهٔ مسیرها safeJson دارند:
 * چکِ content-length + چکِ متنِ خوانده‌شده، سقف ۲۵۶KB، پیام فارسی ۴۱۳/۴۰۰.
 * backup (بازیابی کامل DB) استثنای تعریف‌شده با سقف ۱۶MB است.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { execSync } from 'child_process'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')

test('round49: هیچ route.ts دیگر request.json() خام ندارد', () => {
  let out = ''
  try {
    out = execSync(
      // جداکنندهٔ «/» حیاتی است: بدون آن «src/app/api» به ریشه می‌چسبد، grep
      // مسیر ناموجود می‌گیرد و خروجی خالی → تست به‌طور پوچ پاس می‌شد (باگ دور ۵۰)
      `grep -rl "request.json()" ${root}/src/app/api --include=route.ts || true`,
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    )
  } catch { /* grep بدون نتیجه → خالی */ }
  expect(out.trim()).toBe('')
})

test('round49: safeJson چک دوگانه و سقف پیش‌فرض ۲۵۶KB دارد', () => {
  const src = readFileSync(join(root, 'src/lib/request-guard.ts'), 'utf8')
  expect(src).toContain('content-length')
  expect(src).toContain('await request.text()')
  expect(src).toContain('maxBytes = 256_000')
})

test('round49: backup با سقف صریح ۱۶MB استثنا شده', () => {
  const src = readFileSync(join(root, 'src/app/api/backup/route.ts'), 'utf8')
  expect(src).toContain('safeJson<Record<string, any>>(request, 16 * 1024 * 1024)')
  expect(src).not.toContain('request.json()')
})

test('round49: مسیرهای GET-sensitive سینک/آپلود سقف خودشان را دارند', () => {
  const sync = readFileSync(join(root, 'src/lib/sync.ts'), 'utf8')
  expect(sync).toContain('8 * 1024 * 1024') // syncMaxBodyBytes
  const submit = readFileSync(join(root, 'src/app/api/student-view/submit/route.ts'), 'utf8')
  expect(submit).toContain('safeJson')
  expect(submit).toMatch(/413/)
})
