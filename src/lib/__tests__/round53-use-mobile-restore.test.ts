/**
 * دور ۵۳ — بازگردانیِ رفعِ واقعیِ use-mobile (سرکوبِ تازه، بازگردانده شد):
 *
 * کامیتِ lint دورِ ۵۲ (56a1726) هنگام قفلِ موضعیِ خطاهای باقی‌مانده،
 * پیاده‌سازیِ useSyncExternalStore در use-mobile را هم به نسخهٔ «setState
 * درونِ افکت + eslint-disable» بازگرداند و قفلِ دورِ ۵۱ قرمز شد — یعنی قفل
 * درست کار می‌کرد. این دور رفعِ واقعی را بازگردانی می‌کند و دو قفلِ تازه
 * میبندد:
 *  ۱) use-mobile باید useSyncExternalStore باشد: بدون افکت، بدون setState،
 *     و بدون هیچ directiveِ سرکوب
 *  ۲) هر directiveِ set-state-in-effect در کل src باید توضیحِ هم‌خط داشته
 *     باشد (قفلِ بی‌توضیح در هر فایلی ممنوع — نه فقط فایل‌های دورِ ۵۱)
 */
import { readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')

test('round53: use-mobile رفعِ واقعی را دارد — useSyncExternalStore و بدون هیچ directiveِ سرکوب', () => {
  const src = readFileSync(join(root, 'src/hooks/use-mobile.ts'), 'utf8')
  expect(src).toContain('useSyncExternalStore')
  expect(src).not.toContain('useEffect')
  expect(src).not.toContain('setIsMobile')
  // قفلِ دورِ ۵۲ فقط «eslint-disable» بود؛ اینجا کلِ خانوادهٔ سرکوب بسته شد
  expect(src).not.toContain('eslint-disable')
})

test('round53: هر directiveِ set-state-in-effect در کل src توضیحِ هم‌خط دارد', () => {
  function walk(dir: string): string[] {
    const out: string[] = []
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      const s = statSync(p)
      if (s.isDirectory()) out.push(...walk(p))
      else if (/\.(ts|tsx)$/.test(name) && !p.includes('__tests__')) out.push(p)
    }
    return out
  }

  const files = walk(join(root, 'src'))
  let directives = 0
  for (const f of files) {
    const rel = f.slice(root.length + 1)
    const lines = readFileSync(f, 'utf8').split('\n')
    for (let i = 0; i < lines.length; i++) {
      if (/eslint-disable[^\n]*react-hooks\/set-state-in-effect/.test(lines[i])) {
        directives++
        // اگر توضیحِ « -- » نباشد، همین expect با آدرسِ فایل و خط شکست می‌خورد
        expect(`${rel}:${i + 1} | ${lines[i]}`).toContain(' -- ')
      }
    }
  }
  // پنج قفلِ مستندشدهٔ دورِ ۵۱ + دو قفلِ bot-tools-card + یک قفلِ teacher-app
  // حداقل باید سر جایشان باشند؛ اگر یک‌دفعه صفر شدند یعنی قانونِ react-hooks
  // از eslint-config حذف شده و گیتِ lint کور شده است
  expect(directives).toBeGreaterThanOrEqual(8)
})
