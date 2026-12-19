/**
 * دور ۵۱ — قفلِ پاک‌سازیِ lint (۶ خطای «setState درون افکت» + ۴ directive بی‌استفاده):
 *
 * گیتِ lint در CI (bun run lint → eslint . --max-warnings 0) فقط وقتی می‌تواند
 * سبز باشد که کل مخزن صفر خطا/هشدار باشد. این قفل‌ها می‌گویند:
 *  - فایل‌های پاک‌سازی‌شدهٔ این دور برای همیشه بدون خطا/هشدار می‌مانند
 *  - use-mobile واقعاً به useSyncExternalStore مهاجرت کرده (نه سرکوب)
 *  - قفل‌های موضعی set-state-in-effect دقیقاً همان تعدادِ مستندشده‌اند و
 *    همگی با توضیح‌اند (قفلِ بی‌توضیح ممنوع)
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { spawnSync } from 'child_process'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')

/** فایل‌هایی که این دور پاک شدند — این‌ها باید برای همیشه تمیز بمانند */
const CLEANED_FILES = [
  'src/hooks/use-mobile.ts',
  'src/components/ui/carousel.tsx',
  'src/components/student/student-view.tsx',
  'src/components/student/student-extras.tsx',
  'src/components/teacher/qr-dialog.tsx',
  'src/components/teacher/student-360-view.tsx',
  'src/components/teacher/chat-dialog.tsx',
  'src/app/api/export/route.ts',
]

test('round51: فایل‌های پاک‌سازی‌شده بدون خطا و هشدار می‌مانند (eslint --max-warnings 0)', () => {
  const r = spawnSync('bunx', ['eslint', ...CLEANED_FILES, '--max-warnings', '0'], {
    cwd: root,
    encoding: 'utf8',
  })
  if (r.status !== 0) console.error(`${r.stdout}${r.stderr}`)
  expect(r.status).toBe(0)
}, 120_000)

test('round51: use-mobile با useSyncExternalStore پیاده شده — نه setState در افکت', () => {
  const src = readFileSync(join(root, 'src/hooks/use-mobile.ts'), 'utf8')
  expect(src).toContain('useSyncExternalStore')
  expect(src).not.toContain('setIsMobile')
  expect(src).not.toContain('useEffect')
})

test('round51: قفل‌های موضعی set-state-in-effect این دور دقیقاً ۵ تا و همه با توضیح', () => {
  const expected: Array<[string, number]> = [
    ['src/components/ui/carousel.tsx', 1],
    ['src/components/student/student-view.tsx', 2],
    ['src/components/teacher/qr-dialog.tsx', 1],
    ['src/components/teacher/chat-dialog.tsx', 1],
  ]
  for (const [file, n] of expected) {
    const src = readFileSync(join(root, file), 'utf8')
    const explained = src.match(/eslint-disable(?:-next-line)? react-hooks\/set-state-in-effect --/g) || []
    const all = src.match(/eslint-disable[^\n]*react-hooks\/set-state-in-effect/g) || []
    expect(`${file}: ${explained.length}`).toBe(`${file}: ${n}`) // دقیقاً n قفلِ موضعی
    expect(all.length).toBe(explained.length) // هر قفلی که هست باید توضیح داشته باشد
  }
})
