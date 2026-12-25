/**
 * دور ۶۱ — قفل‌های رفتاریِ گاردهای خالصِ زیرساخت (فاز ۴)
 *
 * ماژول‌های امنیتی/سازگاریِ کوچک تا این دور فقط «حضورشان» در سورس قفل شده بود؛
 * رفتارِ واقعی‌شان نه. این فایل قراردادشان را با ورودی واقعی می‌سنجد:
 *  - secureCompare / safeJson / rate-limit / app-crypto (مسیرِ fail-closed)
 *  - url / public-url (ماتریسِ آدرسِ داخلی/عمومی)
 *  - FK_RELATIONS (ناهمسانیِ رابطه‌ها) و ماتریس اعلانِ شاگرد
 */
import { test, expect, beforeAll, afterAll, describe } from 'bun:test'
import { readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { secureCompare } from '@/lib/secure-compare'
import { safeJson } from '@/lib/request-guard'
import { HttpError } from '@/lib/rbac'
import { allowRate, retryAfterSeconds } from '@/lib/rate-limit'
import { encryptAppSecret, decryptAppSecret } from '@/lib/app-crypto'
import { FK_RELATIONS } from '@/lib/integrity'
import { normalizeBaseUrl, isValidHttpUrl, isInternalUrl } from '@/lib/url'
import { resolvePublicBaseUrl, DEFAULT_PUBLIC_BASE_URL } from '@/lib/public-url'
import { studentNotifPrefs, studentNotifOn, STUDENT_NOTIF_DEFS } from '@/lib/notif-prefs'

// ————— secureCompare —————

test('round61: secureCompare — برابری و نابربری را زمان-ثابت تشخیص می‌دهد', () => {
  expect(secureCompare('secret-1', 'secret-1')).toBe(true)
  expect(secureCompare('secret-1', 'secret-2')).toBe(false)
  expect(secureCompare('سلام دنیا', 'سلام دنیا')).toBe(true)
  expect(secureCompare('a', 'a'.repeat(2))).toBe(false)
})

test('round61: secureCompare — مقدارِ خالی/نامعتبر همیشه false (fail-closed)', () => {
  expect(secureCompare('', '')).toBe(false)
  expect(secureCompare('x', '')).toBe(false)
  expect(secureCompare('', 'x')).toBe(false)
  expect(secureCompare(undefined, undefined)).toBe(false)
  expect(secureCompare(123, 123)).toBe(false) // فقط رشته
})

// ————— safeJson —————

const req = (body: string) =>
  new Request('https://t.test/api', { method: 'POST', body, headers: { 'content-type': 'application/json' } })

test('round61: safeJson — بدنهٔ JSON سالم عبور می‌کند', async () => {
  const out = await safeJson<{ a: number }>(req('{"a":1}'))
  expect(out.a).toBe(1)
})

test('round61: safeJson — سقفِ حجم: ۴۱۳ فارسی با content-lengthِ سرصفحه', async () => {
  try {
    await safeJson(req('{"a":1}'), 2)
    throw new Error('باید ۴۱۳ می‌داد')
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError)
    expect((e as HttpError).status).toBe(413)
    expect((e as Error).message).toBe('حجم درخواست بیش از حد مجاز است')
  }
})

test('round61: safeJson — JSON خراب ۴۰۰ فارسی می‌دهد (نه 500 بی‌صدا)', async () => {
  try {
    await safeJson(req('not-json'))
    throw new Error('باید ۴۰۰ می‌داد')
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError)
    expect((e as HttpError).status).toBe(400)
    expect((e as Error).message).toBe('بدنهٔ درخواست JSON معتبر نیست')
  }
})

// ————— rate-limit —————

test('round61: allowRate — تا سقف اجازه، بعدش مسدود؛ کلیدهای دیگر مستقل', () => {
  const k = `r61-${Date.now()}-a`
  expect(allowRate(k, 3, 60_000)).toBe(true)
  expect(allowRate(k, 3, 60_000)).toBe(true)
  expect(allowRate(k, 3, 60_000)).toBe(true)
  expect(allowRate(k, 3, 60_000)).toBe(false) // پنجره تازه نمی‌شود
  expect(allowRate(`${k}-other`, 3, 60_000)).toBe(true) // کلید دیگر بی‌تقصیر
})

test('round61: allowRate — کلیدِ خالی همیشه اجازه دارد (گاردهای بعدی می‌گیرند)', () => {
  expect(allowRate('', 1, 60_000)).toBe(true)
  expect(allowRate('', 1, 60_000)).toBe(true)
})

test('round61: allowRate — پنجرهٔ تمام‌شده دوباره باز می‌شود + retryAfter', async () => {
  const k = `r61-${Date.now()}-b`
  expect(allowRate(k, 1, 60)).toBe(true)
  expect(allowRate(k, 1, 60)).toBe(false)
  expect(retryAfterSeconds(k)).toBeGreaterThanOrEqual(1)
  await new Promise((r) => setTimeout(r, 120))
  expect(allowRate(k, 1, 60)).toBe(true)
})

test('round61: retryAfterSeconds — کلیدِ ناشناخته ۰ است', () => {
  expect(retryAfterSeconds('r61-never')).toBe(0)
})

// ————— app-crypto —————

describe('round61: app-crypto', () => {
  const ENV = 'APP_ENC_KEY'
  const prev = process.env[ENV]
  beforeAll(() => { process.env[ENV] = 'r61-secret-A' })
  afterAll(() => {
    if (prev === undefined) delete process.env[ENV]
    else process.env[ENV] = prev
  })

  test('round61: app-crypto — رفت‌وبرگشتِ رمزنگاری با ارقام و یونیکد فارسی', async () => {
    const plain = 'refresh-token-۱۲۳-سلام'
    const stored = await encryptAppSecret(plain)
    expect(stored.startsWith('enc:v1:')).toBe(true)
    const back = await decryptAppSecret(stored)
    expect(back.value).toBe(plain)
    expect(back.legacy).toBe(false)
  })

  test('round61: app-crypto — مقدارِ تاریخیِ بدون پیشوند، خام عبور می‌کند با legacy=true', async () => {
    const back = await decryptAppSecret('old-plaintext-token')
    expect(back.value).toBe('old-plaintext-token')
    expect(back.legacy).toBe(true)
  })

  test('round61: app-crypto — مقدارِ غایب، خالیِ ساده (بدون legacy)', async () => {
    expect(await decryptAppSecret(null)).toEqual({ value: '', legacy: false })
    expect(await decryptAppSecret('')).toEqual({ value: '', legacy: false })
    expect(await decryptAppSecret(undefined)).toEqual({ value: '', legacy: false })
  })

  test('round61: app-crypto — کلید اشتباه هیچ‌وقت مقدار خراب برنمی‌گرداند (fail-closed)', async () => {
    const stored = await encryptAppSecret('token-under-A')
    process.env[ENV] = 'r61-secret-B'
    try {
      const back = await decryptAppSecret(stored)
      expect(back.value).toBe('')
      expect(back.legacy).toBe(false)
    } finally {
      process.env[ENV] = 'r61-secret-A'
    }
  })
})

// ————— url / public-url —————

test('round61: isInternalUrl — ماتریس کاملِ شبکه‌های داخلی', () => {
  for (const internal of [
    'http://localhost:3000/x',
    'https://127.0.0.1/api',
    'http://[::1]/x',
    'https://printer.local/x',
    'https://app-xyz-vpc.fcapp.run/api',
    'https://oss-cn.aliyuncs.com/x',
    'https://db.internal/y',
    'http://10.1.2.3/z',
    'http://192.168.1.20/admin',
    'http://172.16.0.5/x',
    'http://172.31.255.1/x',
    'http://100.64.0.1/cgnat',
    'http://100.127.9.9/cgnat',
  ]) {
    expect(isInternalUrl(internal)).toBe(true)
  }
  expect(isInternalUrl('http://100.128.0.1/x')).toBe(false) // بیرونِ CGNAT
  expect(isInternalUrl('http://172.32.0.1/x')).toBe(false) // بیرونِ ۱۶-۳۱
  expect(isInternalUrl('https://8-8-8-8.example.com')).toBe(false)
  expect(isInternalUrl('https://example.com/page')).toBe(false)
})

test('round61: isInternalUrl — آدرسِ خراب fail-closed است (داخلی حساب می‌شود)', () => {
  expect(isInternalUrl(':::not-a-url')).toBe(true)
})

test('round61: normalizeBaseUrl و isValidHttpUrl', () => {
  expect(normalizeBaseUrl('  https://x.ir/  ')).toBe('https://x.ir')
  expect(normalizeBaseUrl('https://x.ir///')).toBe('https://x.ir')
  expect(isValidHttpUrl('https://x.ir')).toBe(true)
  expect(isValidHttpUrl('http://x.ir')).toBe(true)
  expect(isValidHttpUrl('ftp://x.ir')).toBe(false)
  expect(isValidHttpUrl('من آدرس نیستم')).toBe(false)
})

test('round61: resolvePublicBaseUrl — تنظیم‌نشده = پیش‌فرض؛ داخلی = null؛ http ارتقا', () => {
  expect(resolvePublicBaseUrl(undefined)).toBe(DEFAULT_PUBLIC_BASE_URL.replace(/\/+$/, ''))
  expect(resolvePublicBaseUrl(null)).toBe(DEFAULT_PUBLIC_BASE_URL.replace(/\/+$/, ''))
  expect(resolvePublicBaseUrl('')).toBeNull() // «خودی = خودکار»
  expect(resolvePublicBaseUrl('https://kelas.example.com/')).toBe('https://kelas.example.com')
  expect(resolvePublicBaseUrl('http://kelas.example.com')).toBe('https://kelas.example.com')
  expect(resolvePublicBaseUrl('https://app-vpc.fcapp.run')).toBeNull()
  expect(resolvePublicBaseUrl('نه-آدرس')).toBeNull()
})

// ————— FK_RELATIONS / notif-prefs —————

test('round61: FK_RELATIONS — هر رابطه کامل است و زوجِ (جدول، ستون) تکراری نیست', () => {
  expect(FK_RELATIONS.length).toBeGreaterThanOrEqual(25)
  const pairs = new Set(FK_RELATIONS.map((r) => `${r.table}.${r.col}`))
  expect(pairs.size).toBe(FK_RELATIONS.length)
  for (const r of FK_RELATIONS) {
    expect(r.table.length).toBeGreaterThan(0)
    expect(r.col.length).toBeGreaterThan(0)
    expect(r.parent.length).toBeGreaterThan(0)
    expect(r.tomb.length).toBeGreaterThan(0)
  }
})

test('round61: ماتریس اعلان شاگرد — غایب = روشن؛ خراب = روشن؛ فقط کلیدِ false خاموش', () => {
  const all = studentNotifPrefs(null)
  expect(Object.keys(all).length).toBe(STUDENT_NOTIF_DEFS.length)
  for (const d of STUDENT_NOTIF_DEFS) expect(all[d.key]).toBe(true)

  const off = studentNotifPrefs('{"taskReminders":false,"exams":false}')
  expect(off.taskReminders).toBe(false)
  expect(off.exams).toBe(false)
  expect(off.birthday).toBe(true)
  expect(studentNotifOn({ notifPrefs: '{"taskReminders":false}' }, 'taskReminders')).toBe(false)
  expect(studentNotifOn({ notifPrefs: '{"taskReminders":false}' }, 'birthday')).toBe(true)

  for (const broken of ['{oops', 'null-but-string', '[]']) {
    const safe = studentNotifPrefs(broken)
    for (const d of STUDENT_NOTIF_DEFS) expect(safe[d.key]).toBe(true)
  }
})

// ————— قفل‌های ضد-چرخهٔ import (ریشه‌یابیِ TDZِ دور ۶۱) —————

/**
 * باگ دور ۶۱: زنجیرهٔ «هسته→settings→app-crypto→فاساد» با ترتیبِ بارگذاریِ
 * نامناسب، بدنهٔ فاساد (telegram.ts:22 — setNetRecoveryHook) را پیش از پایانِ
 * init هسته اجرا می‌کرد → «Cannot access 'netRecoveryHook' before initialization»
 * و مرگِ همهٔ فایل‌های وابسته. یال app-crypto→فاساد dynamic شد؛ این قفل می‌گوید
 * هیچ ماژولی در closureِ ایستای هسته، فاساد را import نکند — تا این چرخه هرگز
 * از در برنگردد، هر ترتیبی که فایل‌ها بار شوند.
 */
test('round61: closureِ ایستای telegram-core هیچ فاساد-خوری ندارد (ضد- TDZ)', () => {
  const libDir = join(import.meta.dir, '..')
  const facadeRe = /from '(@\/lib\/telegram|\.{1,2}\/telegram)'/
  const seen = new Set<string>()
  const queue = ['telegram-core.ts']
  const offenders: string[] = []
  while (queue.length > 0) {
    const f = queue.shift() as string
    if (seen.has(f)) continue
    seen.add(f)
    if (f !== 'telegram-core.ts' && facadeRe.test(readFileSync(join(libDir, f), 'utf8'))) {
      offenders.push(f)
      continue
    }
    const src = readFileSync(join(libDir, f), 'utf8')
    for (const m of src.matchAll(/from '([^']+)'/g)) {
      let spec = m[1]
      if (spec.startsWith('@/lib/')) spec = spec.slice('@/lib/'.length)
      else if (spec.startsWith('./')) spec = spec.slice(2)
      else if (spec.startsWith('../')) spec = spec.slice(3)
      else continue // node:/پکیج‌ها
      const target = `${spec}.ts`
      if (existsSync(join(libDir, target)) && !seen.has(target)) queue.push(target)
    }
  }
  // دست‌کم هسته و settings و app-crypto و bot-stats باید دیده شده باشند
  expect(seen.has('settings.ts')).toBe(true)
  expect(seen.has('app-crypto.ts')).toBe(true)
  expect(offenders).toEqual([])
})

test('round61: app-crypto کلیدِ تلگرام را فقط dynamic می‌خواند — یالِ چرخه قطع می‌ماند', () => {
  const src = readFileSync(join(import.meta.dir, '..', 'app-crypto.ts'), 'utf8')
  for (const line of src.split('\n')) {
    const t = line.trim()
    if (t.startsWith('import ') || /^} from '/.test(t)) {
      expect(t).not.toMatch(/'(@\/lib\/telegram|\.{1,2}\/telegram)'/)
    }
  }
  expect(src).toContain("await import('./telegram-core')")
})
