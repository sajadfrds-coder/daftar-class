/**
 * chat-store-quickreplies — جواب‌های آمادهٔ گفتگوی استاد↔شاگرد (دور ۳۵).
 * جدا از chat-store چون TgKeyboardButton تایپ تلگرام می‌خواهد و chat-store
 * خالصِ DB بماند؛ تست واحد هم مستقیم همین‌جا را می‌سنجد.
 *
 * دور ۶۸ (چت v۳) — جواب‌های سریع «شخصی»: استاد می‌تواند شش جایگاه را خودش
 * بازنویسی کند (Setting با کلید chat:quickreplies). بدون مقدار ذخیره‌شده،
 * پیش‌فرض‌های دور ۳۵ عیناً می‌مانند — شکلِ دکمه‌ها (۳×۲ و الگوی qr:) قفل
 * تست chatv2 است و تغییر نمی‌کند.
 *
 * دور ۶۸ — تایپ از telegram-core می‌آید نه فاسادِ '@/lib/telegram' (قفل
 * ضد-TDZِ دور ۶۱: هیچ ماژولی در closure ایستای هسته نباید فاساد را import
 * کند؛ این فایل حالا از مسیر chat-store قابل دسترس است).
 */
import type { TgKeyboardButton } from './telegram-core'

/** جواب‌های آمادهٔ پرتکرار معلم زبان — یک‌لمسی، بدون تایپ */
export const QUICK_REPLIES: string[] = [
  'آفرین! 👏 ادامه بده',
  'خیلی خوب بود ✅ منتظر تمرین بعدی‌ات هستم',
  'بررسی می‌کنم و تا چند ساعت جواب می‌دهم 🙏',
  'سؤال‌ت را در جلسهٔ بعد کامل جواب می‌دهم 📚',
  'الان وقت ندارم؛ عصر جواب می‌دهم 🙏',
  'بله، درست گفتی! ✅',
]

/** برچسب کوتاه دکمه از متن کامل پاسخ — خط اول، حداکثر ۱۶ نویسه (فقط برای جواب شخصی) */
export function quickReplyLabel(text: string): string {
  const firstLine = (text || '').split('\n')[0].trim()
  if (!firstLine) return '…'
  return firstLine.length > 16 ? firstLine.slice(0, 15) + '…' : firstLine
}

/** برچسب‌های کاشی‌شدهٔ شش دکمهٔ پیش‌فرض (دور ۳۵ — دست‌نخورده) */
const DEFAULT_QR_LABELS = ['👍 آفرین', '✅ خوب بود', '🙏 بررسی می‌کنم', '📚 در جلسه', '🕐 بعداً جواب می‌دهم', '✅ درست گفتی']

/**
 * دور ۶۸ — پاک‌سازی جواب‌های شخصی: همیشه دقیقاً QUICK_REPLIES.length جایگاه
 * برمی‌گرداند؛ جایگاهِ خالی/نامعتبر به پیش‌فرض همان ایندکس برمی‌گردد تا
 * شکل دکمه‌ها و بازهٔ ایندکسِ قفل chatv2 (۰..len-1) همیشه پابرجا بماند.
 */
export function effectiveQuickReplies(custom?: string[] | null): string[] {
  const out = [...QUICK_REPLIES]
  if (!Array.isArray(custom)) return out
  for (let i = 0; i < out.length && i < custom.length; i++) {
    const v = typeof custom[i] === 'string' ? custom[i].trim().slice(0, 200) : ''
    if (v.length >= 2) out[i] = v
  }
  return out
}

/** دکمه‌های پاسخ سریع — سه ردیفِ دو-تایی، پرتکرارترین جواب‌های معلم.
 *  دور ۶۸ — آرگومان اختیاری custom: جواب‌های شخصی استاد (الگوی CallbackData
 *  و چیدمان ۳×۲ دست‌نخورده — قفل chatv2). */
export function quickReplyRows(studentId: string, custom?: string[] | null): TgKeyboardButton[][] {
  const replies = custom ? effectiveQuickReplies(custom) : QUICK_REPLIES
  const mk = (idx: number): TgKeyboardButton => ({
    // جایگاهِ دست‌نخورده = برچسب کاشی‌شدهٔ دور ۳۵؛ جایگاه شخصی = برچسبِ مشتق
    text: replies[idx] === QUICK_REPLIES[idx] ? DEFAULT_QR_LABELS[idx] : quickReplyLabel(replies[idx]),
    callbackData: `qr:${studentId}:${idx}`,
  })
  return [
    [mk(0), mk(1)],
    [mk(4), mk(3)],
    [mk(2), mk(5)],
  ]
}
