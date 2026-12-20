/**
 * youtube — ابزار یوتیوب (دور ۵۲).
 *
 * استخراج شناسهٔ ویدیو از رایج‌ترین شکل‌های لینک یوتیوب:
 *   youtube.com/watch?v=… ، youtu.be/… ، /shorts/… ، /embed/… ، /live/…
 *
 * هم در سرور (مسیر ارسال ویدیو به همه) و هم در کلاینت (پیش‌نمایشِ داخلِ
 * حباب چت) استفاده می‌شود — برای همین خالصِ بدون-واگذاری (pure) است.
 */

const YT_PATTERNS: RegExp[] = [
  /(?:youtube\.com\/watch\?(?:[^\s#&]*&)*v=)([\w-]{6,})/i,
  /youtu\.be\/([\w-]{6,})/i,
  /youtube\.com\/shorts\/([\w-]{6,})/i,
  /youtube\.com\/embed\/([\w-]{6,})/i,
  /youtube\.com\/live\/([\w-]{6,})/i,
]

/** شناسهٔ ویدیوی اولِ لینک داده‌شده — null یعنی لینک یوتیوبِ قابل‌پخش نیست */
export function youtubeVideoId(input: string): string | null {
  const raw = String(input || '').trim()
  if (!raw) return null
  for (const re of YT_PATTERNS) {
    const m = raw.match(re)
    if (m?.[1]) return m[1]
  }
  return null
}

/** همهٔ شناسه‌های یوتیوبِ داخل یک متن (حداکثر max تا) — برای پیش‌نمایشِ چت */
export function youtubeVideoIds(text: string, max = 2): string[] {
  const found: string[] = []
  const seen = new Set<string>()
  for (const chunk of String(text || '').split(/\s+/)) {
    if (!/^https?:\/\//i.test(chunk) && !/^youtu\.be\//i.test(chunk)) continue
    const id = youtubeVideoId(chunk)
    if (id && !seen.has(id)) {
      seen.add(id)
      found.push(id)
      if (found.length >= max) break
    }
  }
  return found
}

/** آیا لینکِ یوتیوب داخل متن هست؟ */
export function hasYoutubeLink(text: string): boolean {
  return youtubeVideoId(String(text || '')) !== null || /youtu\.be\//i.test(text)
}

/** آدرسِ پخشِ امنِ embed — nocookie برای حریم خصوصی شاگردها */
export function youtubeEmbedUrl(id: string): string {
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`
}
