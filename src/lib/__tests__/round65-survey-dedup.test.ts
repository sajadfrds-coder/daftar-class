/**
 * دور ۶۵ — قفل‌های رفتاریِ بستنِ نظرسنجیِ دوبل + نشانگرهای معتبرِ رخداد
 *
 * باگِ این دور (دو لایه):
 *
 * لایهٔ ۱ — دو تولیدکنندهٔ نظرسنجی پس از کلاس، دو گاردِ مستقل:
 *   dailyMorningBriefِ دور ۶۲ ثابت کرد که وقتی دو تولیدکننده روی یک کار
 *   مشترک هستند، هر گاردِ مستقل یعنی دوبل. برای نظرسنجیِ پس از کلاس هنوز
 *   همین نقص بود:
 *     • autoSessionSurveys در scheduler.ts (هر تیکِ ۳۰ دقیقه‌ایِ نگهداری)
 *       با BotEvent kind='fbprompt' گارد می‌شد؛
 *     • sendPostSessionSurvey در smart-reminders.ts (زمان‌بندِ یادآورِ هوشمند
 *       + مسیر /api/smart-reminders) با CAS روی Setting گارد می‌شد؛
 *   پنجره‌هایشان هم‌پوشانی کامل داشت (اینجا: هر تیک پس از ۹۰ دقیقه تا ۴۸
 *   ساعت؛ آنجا: ±۱۵ دقیقه حولِ ۹۰ دقیقه) → شاگرد برای یک جلسه تا دو نظرسنجی
 *   می‌گرفت. درمان، همان الگوی «پرچمِ مشترک» دور ۶۲: یک کلیدِ مشترک با
 *   «مقدارِ یکسان» — چون CAS فقط مقدارِ یکسان را رد می‌کند، هر انحرافِ مقدار
 *   یعنی گاردِ سوراخ.
 *
 * لایهٔ ۲ — نشانگرهای BotEventِ ضدتکرار «بی‌اعتبار» بودند: در پنج نقطه
 *   (fbprompt + noshow + parentAbsence + prechk + postfu) ردیفِ نشانگر با
 *   .catch(() => {}) ساخته می‌شد و پیام همان تیک می‌رفت؛ زیرِ ازدحامِ
 *   SQLITE_BUSY نشانگر ثبت نمی‌شد ولی پیام می‌رفت → تیکِ بعد نشانگر پیدا
 *   نمی‌شد و همان پیام دوبل می‌رفت. حالا create شکست‌خورده = بدون ارسال.
 *
 * این فایل قفل می‌کند:
 *  ۱) خودِ CAS روی کلیدِ مشترکِ نظرسنجی: نخستین ادعا می‌برد، دومیِ همان مقدار رد می‌شود
 *  ۲) قراردادِ «مقدارِ یکسان»: مقدارِ دیگر گارد نمی‌شود — پس هر دو تولیدکننده
 *     باید دقیقاً 'sent' ادعا کنند
 *  ۳) گاردهای منبع (به سبکِ دور ۵۴): کلیدِ مشترک در هر دو تولیدکننده + حفظِ
 *     ردیفِ ممیزیِ BotEvent + معتبربودنِ چهار نشانگرِ advanced-reminders
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'
import { claimSettingFlag } from '@/lib/settings'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

// ————— ۱) قلبِ ضد-دوبل: کلیدِ مشترک، مقدارِ مشترک —————

test('round65: دو تولیدکنندهٔ نظرسنجی روی یک کلید — نخستین ادعا می‌برد، دومیِ همان مقدار رد می‌شود', async () => {
  const key = `fbprompt:round65-${Date.now()}`
  // تولیدکنندهٔ اول (هر کدام که زودتر برسد — زمان‌بندِ نگهداری یا یادآورِ هوشمند)
  expect(await claimSettingFlag(key, 'sent')).toBe(true)
  // تولیدکنندهٔ دوم در همان تیک یا تیکِ بعد — دقیقاً همان مقدار → رد؛ نظرسنجیِ دوبل بسته شد
  expect(await claimSettingFlag(key, 'sent')).toBe(false)
  expect(await claimSettingFlag(key, 'sent')).toBe(false) // تیک‌های بعدی هم رد
})

test('round65: قراردادِ مقدارِ یکسان — مقدارِ دیگر گارد نمی‌شود (چرا هر دو باید دقیقاً sent ادعا کنند)', async () => {
  const key = `fbprompt:round65-v-${Date.now()}`
  expect(await claimSettingFlag(key, 'sent')).toBe(true)
  // اگر یکی 'sent' و دیگری مثلاً 'sent!' ادعا می‌کرد، CAS ورق می‌خورد و دوبل می‌ماند:
  expect(await claimSettingFlag(key, 'sent!')).toBe(true)
})

// ————— ۲) گاردهای منبع — بازگشتِ باگ را قرمز می‌کنند —————

test('round65: scheduler — نظرسنجی پیش از ارسال، همان کلیدِ مشترک را با همان مقدار ادعا می‌کند', () => {
  const src = read('src/lib/scheduler.ts')
  expect(src).toContain("claimSettingFlag(`fbprompt:${s.id}`, 'sent')")
  // ردیفِ ممیزیِ BotEvent حفظ شده (پنل /debug و تاریخچه به آن تکیه دارند)
  expect(src).toContain("kind: 'fbprompt'")
  // ادعا باید «قبل از» ساختِ ردیفِ ممیزی بیاید — کلیدِ مشترک گاردِ اصلی است
  expect(src.indexOf("claimSettingFlag(`fbprompt:${s.id}`, 'sent')")).toBeLessThan(
    src.indexOf("kind: 'fbprompt', chatId")
  )
})

test('round65: smart-reminders — تولیدکنندهٔ دوم همان کلید و همان مقدار را نگه می‌دارد (نیمهٔ دیگرِ پرچمِ مشترک)', () => {
  const src = read('src/lib/smart-reminders.ts')
  expect(src).toContain("claimSettingFlag(`fbprompt:${session.id}`, 'sent')")
})

test('round65: advanced-reminders — چهار نشانگرِ ضدتکرار معتبرند (create شکست‌خورده = بدون ارسال، تیکِ بعد تلاش دوباره)', () => {
  const src = read('src/lib/advanced-reminders.ts')
  const authoritative = src.split('.then(() => true).catch(() => false)').length - 1
  expect(authoritative).toBeGreaterThanOrEqual(4)
  const gated = src.split('if (!marked) continue').length - 1
  expect(gated).toBeGreaterThanOrEqual(4)
  // الگوی قدیمیِ بی‌اعتبار برای نشانگرهای ضدتکرار نباید برگردد:
  // createِ نشانگر دیگر مستقیماً با .catch(() => {}) «اتمام» نمی‌یابد
  expect(src).not.toContain('detail: `noshow:${session.id}`,\n        studentId: session.studentId,\n      },\n    }).catch(() => {})')
})
