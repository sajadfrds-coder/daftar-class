/**
 * دور ۵۹ — CI سبز: دیتابیسِ آزمایشی برای گیتِ Test
 *
 * شاهد: اجرای CI روی کامیت dbdfcf0 (دور ۵۸) در گیتِ Test با «Test failure» شکست خورد
 * در حالی که همان ۱۶۷ تست محلی سبز بود. علت: فایل .env (و DATABASE_URL داخلش)
 * gitignored است و در رانرِ CI وجود ندارد؛ تست‌های رفتاری که به Prisma/SQLite
 * واقعی می‌خورند بدون آن متغیر نمی‌خوانند. شبیه‌سازیِ محلی (بدون .env + دیتابیسِ
 * تازه + db push) ۱۶۷/۱۶۷ سبز را تأیید کرد — پس همین ترکیب باید در CI تکرار شود.
 *
 * قفل‌ها:
 *  ۱. job متغیر DATABASE_URL را تعریف می‌کند (فایلِ تازه در /tmp — نه دیتابیسِ واقعی)
 *  ۲. گیتِ «Prepare test DB» پیش از «bun test» اجرا می‌شود — ترتیب بخشی از قرارداد است
 *  ۳. heredocِ اسکریپتِ بازتولیدِ workflow هنوز عیناً همان ci.yml است (قفلِ دور ۵۴)
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')
const yml = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')

test('round59: ci.yml دیتابیسِ آزمایشی را برای تست‌ها تعریف می‌کند', () => {
  expect(yml).toContain('DATABASE_URL: file:/tmp/daftar-ci.db')
})

test('round59: گیتِ آماده‌سازی دیتابیس پیش از اجرای تست است', () => {
  const dbPushAt = yml.indexOf('bunx prisma db push --skip-generate')
  const testAt = yml.indexOf('bun test')
  expect(dbPushAt).toBeGreaterThan(-1)
  expect(testAt).toBeGreaterThan(-1)
  // db push باید پیش از bun test باشد — وگرنه تست‌ها دیتابیسِ بی‌اسکیمای می‌گیرند
  expect(dbPushAt).toBeLessThan(testAt)
})

test('round59: heredocِ اسکریپتِ بازتولیدِ workflow عیناً همان ci.yml است', () => {
  const sh = readFileSync(join(root, 'scripts/add-ci-workflow.sh'), 'utf8')
  const marker = "cat > \"$DEST\" <<'EOF'\n"
  const start = sh.indexOf(marker)
  expect(start).toBeGreaterThan(-1)
  const end = sh.indexOf('EOF\n', start + marker.length)
  expect(end).toBeGreaterThan(start)
  expect(sh.slice(start + marker.length, end)).toBe(yml)
})
