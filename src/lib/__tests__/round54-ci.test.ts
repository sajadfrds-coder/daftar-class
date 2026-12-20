/**
 * دور ۵۴ — قفلِ خطِ CI:
 *
 * بدهیِ قدیمی: ci.yml هرگز روی مخزن فرود نیامد (اپِ OAuthِ دستیار اجازهٔ
 * نوشتن در .github/workflows/ ندارد و فایل هرگز محلیاً push نشد) و اسکریپتِ
 * add-ci-workflow فقط سه گیتِ اول را میساخت — بدون bun test و بدون build.
 * این دور workflowِ کامل را می‌بندد و سه چیز را قفل می‌کند:
 *  ۱) ci.yml باید هر شش گیت را به‌ترتیب درست اجرا کند: نصبِ قفل‌شدهٔ
 *     lockfile → prisma → tsc → lint → test → build، با تریگرِ push/main +
 *     pull_request و منطقهٔ زمانیِ اپ (تهران) تا تست‌های تاریخ/پول نشکنند
 *  ۲) heredocِ اسکریپت باید عیناً همان ci.yml باشد — نه نسخهٔ ناقصِ قدیمی —
 *     تا هرگز workflowِ سه‌گیتِ ناقص دوباره تولید نشود
 *  ۳) هر ${{ درونِ هر دو فایل باید همان خط بسته شود (یاملِ معتبر)
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')

test('round54: ci.yml هر شش گیت را به‌ترتیب درست اجرا می‌کند', () => {
  const yml = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
  const gates = [
    'bun install --frozen-lockfile',
    'bun run db:generate',
    'bunx tsc --noEmit',
    'bun run lint',
    'bun test',
    'bun run build',
  ]
  let at = -1
  for (const g of gates) {
    // هم باید موجود باشد هم پس از گیتِ قبلی — ترتیبِ گیت‌ها بخشی از قرارداد است
    const i = yml.indexOf(g)
    expect(i).toBeGreaterThan(at)
    at = i
  }
  // تریگرها: push روی main + هر pull_request
  expect(yml).toContain('branches: [main]')
  expect(yml).toContain('pull_request:')
  // منطقهٔ زمانی اپ باید روی CI هم تهران باشد
  expect(yml).toContain('TZ: Asia/Tehran')
  // باگِ یاملِ ناقص هرگز نباید برگردد
  expect(yml).not.toContain('branches: ain]')
  for (const line of yml.split('\n')) {
    if (line.includes('${{')) expect(line.includes('}}')).toBe(true)
  }
})

test('round54: heredocِ اسکریپت عیناً همان ci.yml است — نه نسخهٔ ناقصِ قدیمی', () => {
  const sh = readFileSync(join(root, 'scripts/add-ci-workflow.sh'), 'utf8')
  const yml = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
  const marker = "cat > \"$DEST\" <<'EOF'\n"
  const start = sh.indexOf(marker)
  expect(start).toBeGreaterThan(-1)
  const end = sh.indexOf('EOF\n', start + marker.length)
  expect(end).toBeGreaterThan(start)
  const heredoc = sh.slice(start + marker.length, end)
  // مقایسهٔ کامل — هر انحرافِ آینده بین اسکریپت و workflow فوراً قرمز میشود
  expect(heredoc).toBe(yml)
  expect(heredoc).toContain('bun test')
  expect(heredoc).toContain('bun run build')
})
