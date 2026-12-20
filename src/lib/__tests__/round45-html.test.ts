/**
 * دور ۴۵ — قفلِ رگرسیونِ کلاسِ تزریقِ HTML:
 *
 * چهار مسیر text/html خام + دو دروازهٔ وب‌هوک/رله باید دفاع‌هایشان سر جایش
 * بماند:
 *  - parent-report / report-card / invoice: هر فیلدِ کنترل‌شده (نام، متن،
 *    یادداشت، خروجی AI) با esc/escapeHtml/escHtml داخل قالب می‌رود —
 *    حذفِ این فراخوانی‌ها یعنی XSS ذخیره‌شده روی صفحهٔ والد/استاد.
 *  - files/[name]: فقط خانواده‌های امن inline سرو می‌شوند (INLINE_SAFE)؛
 *    HTML/SVG/JS همیشه octet-stream + nosniff + دانلود (P0 دور ۲۲).
 *  - webhook و relay: secret با secureCompare (زمان-ثابت) چک می‌شود.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string) => readFileSync(join(root, rel), 'utf8')

test('round45: سه مسیر گزارش HTML از helperهای escape استفاده می‌کنند', () => {
  const pr = read('src/app/api/parent-report/route.ts')
  expect(pr).toMatch(/esc\(/)
  expect(pr).toMatch(/\$\{esc\(c\.name\)\}/)
  const rc = read('src/app/api/report-card/route.ts')
  expect(rc).toMatch(/escapeHtml\(student\.name\)/)
  expect(rc).toMatch(/escapeHtml\(s\)/) // strengths/weaknesses/recommendations
  const inv = read('src/app/api/finance/invoice/[id]/route.ts')
  expect(inv).toMatch(/escHtml\(studentName\)/)
  expect(inv).toMatch(/escHtml\(payment\.note\)/)
})

test('round45: در report-card فیلد kind فقط از واژگان بسته می‌آید', () => {
  // fallback `|| g.kind` بدون escape امن است فقط اگر kind با zod enum محدود باشد
  const schemas = read('src/lib/api-schemas.ts')
  expect(schemas).toMatch(/kind: z\.enum\(\[/)
})

test('round45: سروِ فایل فقط خانواده‌های امن inline + nosniff', () => {
  const src = read('src/app/api/files/[name]/route.ts')
  expect(src).toMatch(/INLINE_SAFE/)
  expect(src).toMatch(/'X-Content-Type-Options': 'nosniff'/)
  expect(src).toMatch(/application\/octet-stream/)
})

test('round45: وب‌هوک و رله هر دو secret را زمان-ثابت چک می‌کنند', () => {
  const ha = read('src/lib/telegram-ha.ts')
  expect(ha).toMatch(/secureCompare\(provided, t\.webhookSecret\)/)
  const relay = read('src/app/api/telegram/relay/route.ts')
  expect(relay).toMatch(/secureCompare\(provided, t\.webhookSecret\)/)
})
