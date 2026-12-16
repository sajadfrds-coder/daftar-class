/**
 * فلش‌کارت لایتنر (فاز ۲) — ۶ جعبه با فاصله‌های مرور فزاینده.
 *
 * جعبهٔ ۰: همین حالا (۱۰ دقیقه بعد)
 * جعبهٔ ۱: فردا | ۲: ۳ روز | ۳: ۷ روز | ۴: ۱۴ روز | ۵: ۳۰ روز
 * پاسخ درست → جعبهٔ بالاتر؛ پاسخ غلط → برگشت به جعبهٔ ۰.
 */

export const BOX_INTERVALS_MINUTES = [10, 24 * 60, 3 * 24 * 60, 7 * 24 * 60, 14 * 24 * 60, 30 * 24 * 60]

export function nextReview(box: number, correct: boolean, now = new Date()): { box: number; next: Date } {
  const nb = correct ? Math.min(5, box + 1) : 0
  const minutes = BOX_INTERVALS_MINUTES[nb]
  return { box: nb, next: new Date(now.getTime() + minutes * 60_000) }
}

/** کارت‌های رسیده برای مرور (سقف مشخص برای هر نشست) */
export function dueCards<T extends { nextReviewAt: Date }>(cards: T[], limit = 20, now = new Date()): T[] {
  return cards
    .filter((c) => new Date(c.nextReviewAt).getTime() <= now.getTime())
    .sort((a, b) => new Date(a.nextReviewAt).getTime() - new Date(b.nextReviewAt).getTime())
    .slice(0, limit)
}
