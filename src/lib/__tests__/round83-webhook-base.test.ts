/**
 * دور ۸۳ — قرنطینهٔ «مسیر ربات» در سینک دو-جهته:
 *
 * publicBaseUrl همان آدرسی است که وب‌هوک تلگرام و لینک‌های عمومی شاگردها
 * از رویش ساخته می‌شوند و مالِ «این» دیپلوی است. یک نمونهٔ همتا (مثلاً یک
 * سایت ابریِ کهنه با کپی seed) نباید بتواند این کلید را با دامنهٔ خودش
 * بازنویسی کند؛ شاهد حادثهٔ ۲۰۲۶-۱۲-۲۹: وب‌هوک به نمونهٔ کهنه رفت و خیلی
 * از مسیرهای ربات «پیدا نشد» شدند.
 *
 * این تست سه چیز را قفل می‌کند:
 *  ۱. publicBaseUrl در فهرست فرّارهاست (هرگز در اسنپ‌شات push نمی‌رود)
 *  ۲. اسنپ‌شاتِ تنظیماتِ سینک آن را جا نمی‌گذارد (منبعِ واقعی خط ۲۶۴)
 *  ۳. applyِ سینک مقدار همتا را روی ردیف محلی نمی‌نویسد (منبعِ واقعی خط ~۱۴۷۹)
 */
import { test, expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { isVolatileSettingKey } from '../sync'
import { resolvePublicBaseUrl, DEFAULT_PUBLIC_BASE_URL } from '../public-url'

test('round83: publicBaseUrl فرّار است — هرگز سینک نمی‌شود', () => {
  expect(isVolatileSettingKey('publicBaseUrl')).toBe(true)
  // همسایه‌های مسیر ربات هم باید فرّار بمانند
  expect(isVolatileSettingKey('telegram')).toBe(true)
  expect(isVolatileSettingKey('instanceId')).toBe(true)
})

test('round83: اسنپ‌شات سینک publicBaseUrl را جا نمی‌گذارد (سورس واقعی)', () => {
  const src = readFileSync(new URL('../sync.ts', import.meta.url), 'utf8')
  expect(src).toContain("'publicBaseUrl',")
  // snapshotِ push و snapshotِ دوم باید هر دو با همان notIn فرّارها ساخته شوند
  const notInCount = src.split('notIn: Array.from(VOLATILE_SETTING_KEYS)').length - 1
  expect(notInCount).toBeGreaterThanOrEqual(2)
})

test('round83: applyِ سینک تنظیماتِ فرّار را از peer رد می‌کند (سورس واقعی)', () => {
  const src = readFileSync(new URL('../sync.ts', import.meta.url), 'utf8')
  // گارد داخل حلقهٔ تنظیمات — ردیف فرّار قبل از upsert رد می‌شود
  expect(src).toMatch(/VOLATILE_SETTING_KEYS\.has\(r\.key\)\) continue/)
})

test('round83: resolvePublicBaseUrl بدون تنظیم، آدرس پیش‌فرضِ همین دیپلوی را می‌دهد', () => {
  const v = resolvePublicBaseUrl(null)
  expect(v).toBe(DEFAULT_PUBLIC_BASE_URL)
  expect(String(v)).toContain('space-z.ai')
})
