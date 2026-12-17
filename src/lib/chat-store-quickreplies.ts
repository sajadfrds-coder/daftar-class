/**
 * chat-store-quickreplies — جواب‌های آمادهٔ گفتگوی استاد↔شاگرد (دور ۳۵).
 * جدا از chat-store چون TgKeyboardButton تایپ تلگرام می‌خواهد و chat-store
 * خالصِ DB بماند؛ تست واحد هم مستقیم همین‌جا را می‌سنجد.
 */
import type { TgKeyboardButton } from '@/lib/telegram'

/** جواب‌های آمادهٔ پرتکرار معلم زبان — یک‌لمسی، بدون تایپ */
export const QUICK_REPLIES: string[] = [
  'آفرین! 👏 ادامه بده',
  'خیلی خوب بود ✅ منتظر تمرین بعدی‌ات هستم',
  'بررسی می‌کنم و تا چند ساعت جواب می‌دهم 🙏',
  'سؤال‌ت را در جلسهٔ بعد کامل جواب می‌دهم 📚',
  'الان وقت ندارم؛ عصر جواب می‌دهم 🙏',
  'بله، درست گفتی! ✅',
]

/** دکمه‌های پاسخ سریع — سه ردیفِ دو-تایی، پرتکرارترین جواب‌های معلم */
export function quickReplyRows(studentId: string): TgKeyboardButton[][] {
  const mk = (label: string, idx: number): TgKeyboardButton => ({
    text: label, callbackData: `qr:${studentId}:${idx}`,
  })
  return [
    [mk('👍 آفرین', 0), mk('✅ خوب بود', 1)],
    [mk('🕐 بعداً جواب می‌دهم', 4), mk('📚 در جلسه', 3)],
    [mk('🙏 بررسی می‌کنم', 2), mk('✅ درست گفتی', 5)],
  ]
}
