/**
 * ————————————————————————————————————————————————
 *  دور ۸۹ (دی ۱۴۰۵) — هستهٔ خالصِ پیام صوتیِ گفتگو — chat-voice-core.ts
 * ————————————————————————————————————————————————
 *
 *  «پیام‌رسان و ارسال و دریافت تکالیف»: ضبطِ مستقیمِ صدا در خودِ گفتگو —
 *  بازخوردِ صوتیِ استاد و سؤال/تمرینِ تلفظِ شاگرد، بدونِ فایل‌چینِ دستی.
 *  حبابِ صوتی و مرزِ فایل از قبل زنده‌اند (دور ۸۶: پخش‌کنندهٔ audio/* با
 *  mime مقدم بر kind + webUploadFileError دور ۸۲) — این هسته فقط «ضبط» را
 *  قفل می‌کند؛ هیچ مسیرِ ارسالِ جدیدی ساخته نمی‌شود.
 *
 *  این فایل «هستهٔ خالص» است (الگوی دورهای ۶۱/۷۰/۸۲/۸۶): هیچ I/O، هیچ
 *  DOM، هیچ MediaRecorder — فقط توابعِ محض که قلابِ useVoiceRecorder و
 *  تست‌های bun (round89-chat-voice.test.ts) رویشان قفل می‌شوند:
 *
 *   • pickRecorderMime  — انتخابِ MIME ضبط از فهرستِ اولویتِ مرورگرها
 *   • voiceFileExt      — MIME → پسوندِ امنِ فایل (هرگز اجرایی نیست)
 *   • voiceFileName     — نامِ پایدار: voz-YYYYMMDD-HHmmss.<ext>
 *   • voiceTickLabel    — شمارندهٔ فارسیِ «۱:۵۹»
 *   • voiceTooLongError — سقفِ ۳ دقیقه + پیامِ فارسی
 */

import { faDigits } from '@/lib/jalali'

/**
 * سقفِ هر ضبط — ۳ دقیقه؛ در سقف، ضبط خودکار و بی‌صدا تمام می‌شود
 * (مثل تلگرام). opus در ~۲۴kbps یعنی ۳ دقیقه ≈ ۵۴۰KB — بسیار زیرِ
 * مرزِ ۲۵ مگابایتِ دور ۸۲؛ سقفِ واقعیِ فایل همان webUploadFileError است.
 */
export const VOICE_MAX_MS = 180_000

/**
 * فهرستِ اولویتِ MIMEهای ضبط — ترتیب مهم است:
 *   ۱) webm/opus — کروم/ادج/فایرفاکسِ تازه (فشرده‌ترین، هم‌خانوادهٔ ویس تلگرام)
 *   ۲) mp4/aac   — سافاری (وبم را نمی‌خورد؛ پشتیبانِ مطمئنِ اپل)
 *   ۳) ogg/opus  — فایرفاکسِ قدیمی
 * هیچ‌کدام پشتیبانی نشود → null؛ قلاب یا بی‌کدک ضبط می‌کند یا (بدون
 * MediaRecorder اصلاً) دکمهٔ 🎙 رندر نمی‌شود (درسِ دکمهٔ مردهٔ دور ۵۷).
 */
export const VOICE_MIME_CANDIDATES: readonly string[] = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
]

/** انتخابِ MIME ضبط — اولین گزینهٔ پذیرفته‌شده؛ هیچ‌کدام → null */
export function pickRecorderMime(isSupported: (mime: string) => boolean): string | null {
  for (const mime of VOICE_MIME_CANDIDATES) {
    if (isSupported(mime)) return mime
  }
  return null
}

/**
 * MIME → پسوندِ فایل. ناشناخته → 'dat' (دادهٔ خام) — پسوندِ خنثی که
 * هرگز در deny-list اجرایی/اسکریپتِ دور ۸۲ نیست؛ صدا از مسیرِ درستی
 * نیامده باشد هم مرزِ سرور همان می‌ماند.
 */
export function voiceFileExt(mimeType: string): 'webm' | 'm4a' | 'ogg' | 'dat' {
  const m = (mimeType || '').toLowerCase()
  if (m.includes('webm')) return 'webm'
  if (m.includes('mp4') || m.includes('aac')) return 'm4a'
  if (m.includes('ogg') || m.includes('opus')) return 'ogg'
  return 'dat'
}

/**
 * نامِ فایلِ ضبط — voz-YYYYMMDD-HHmmss.<ext> از تاریخِ ISO.
 * پایدار و تست‌پذیر (بدون وابستگی به منطقهٔ زمانیِ پروسه)، لاتینِ امن
 * (بدون نویسهٔ مسیر/فاصله) و هم‌الگوی نام‌های اسپانیاییِ بقیهٔ سیستم
 * (tarea/diario/voz).
 */
export function voiceFileName(date: Date, mimeType: string): string {
  const iso = date.toISOString() // YYYY-MM-DDTHH:mm:ss.sssZ
  const stamp = iso
    .replace(/[-:]/g, '') // خط تیره و دونقطه‌های تاریخ/ساعت
    .replace('T', '-') // جداکنندهٔ تاریخ/ساعت
    .slice(0, 15) // YYYYMMDD-HHmmss
  return `voz-${stamp}.${voiceFileExt(mimeType)}`
}

/**
 * شمارندهٔ زمانِ ضبط — «دقیقه:ثانیه» با ارقام فارسی (۰:۰۵ … ۳:۰۰).
 * منفی/NaN → ۰:۰۰؛ شمارندهٔ زنده هرگز عددِ منفی نشان نمی‌دهد.
 */
export function voiceTickLabel(ms: number): string {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${faDigits(m)}:${faDigits(String(s).padStart(2, '0'))}`
}

/**
 * سقفِ ۳ دقیقه — توقفِ خودکار در خودِ قلاب بی‌صدا انجام می‌شود؛ این تابع
 * گاردِ نمایشی/دستی است: در سقف و زیرِ سقف null، بعد از سقف پیامِ فارسی.
 */
export function voiceTooLongError(ms: number): string | null {
  if (ms <= VOICE_MAX_MS) return null
  return 'پیام صوتی بیشتر از ۳ دقیقه نمی‌شود — کوتاه‌تر و دوباره ضبط کن'
}
