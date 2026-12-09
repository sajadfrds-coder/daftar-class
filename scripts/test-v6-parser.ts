/**
 * تست تاریخ/ساعت‌خوان فارسی نسخهٔ ۶ — اجرای مستقل با bun
 * (بدون لمس دیتابیس؛ فقط ماژول بدون وابستگی به DB import می‌شود)
 */
import { parsePersianDateTime, parseTimeOnly } from '../src/lib/telegram-v6'

const now = new Date(2026, 11, 8, 10, 30) // سه‌شنبه ۸ دسامبر ۲۰۲۶ (۲ آذر ۱۴۰۵؟ نه — ۱۴۰۵/۹/۱۷)

function show(label: string, raw: string) {
  const r = parsePersianDateTime(raw, now)
  if (!r) {
    console.log(`${label.padEnd(28)} «${raw}» → null`)
    return
  }
  console.log(
    `${label.padEnd(28)} «${raw}» → ${r.date.toLocaleString('fa-IR')} (hasTime=${r.hasTime})`
  )
}

console.log('=== امروز:', now.toString(), '===\n')
show('فردا + ساعت', 'فردا 17')
show('فردا + ساعت:دقیقه', 'فردا ساعت 17:30')
show('فردا ارقام فارسی', 'فردا ۱۷:۳۰')
show('پس‌فردا', 'پس‌فردا 10:30')
show('امروز', 'امروز 15')
show('امروز (ساعت گذشته)', 'امروز 8')
show('+3 روز', '+3 17')
show('تاریخ شمسی', '1405/9/20 17')
show('تاریخ شمسی کوتاه', '05/9/20 17:15')
show('روز هفته — جمعه', 'جمعه 16')
show('روز هفته — چهارشنبه', 'چهارشنبه 18:30')
show('روز هفته بدون ساعت', 'شنبه')
show('فقط ساعت (بدون تاریخ)', '17:30')
show('متن بی‌معنی', 'سلام حالت چطوره')

console.log('\n=== parseTimeOnly ===')
for (const t of ['17', '17:30', '۱۷', '9:05', 'ساعت 18']) {
  console.log(`«${t}» →`, parseTimeOnly(t))
}

// بررسی صحت هفته: 2026-12-08 سه‌شنبه است (getDay()=2) → شنبه گذشته، شنبه آینده = 2026-12-12
const sat = parsePersianDateTime('شنبه 16', now)
if (sat) {
  console.log('\nشنبه باید 2026-12-12 باشد →', sat.date.toISOString().slice(0, 10), sat.date.getHours() + ':' + sat.date.getMinutes())
}
const wed = parsePersianDateTime('چهارشنبه 18:30', now)
if (wed) {
  console.log('چهارشنبه باید 2026-12-09 باشد →', wed.date.toISOString().slice(0, 10), wed.date.getHours() + ':' + wed.date.getMinutes())
}
