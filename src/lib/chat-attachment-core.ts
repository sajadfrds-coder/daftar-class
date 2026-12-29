/**
 * ————————————————————————————————————————————————
 *  دور ۸۶ (دی ۱۴۰۵) — هستهٔ خالصِ پیوستِ گفتگو — chat-attachment-core.ts
 * ————————————————————————————————————————————————
 *
 *  پیام‌رسانِ پیوست‌دار: فایل داخلِ خودِ گفتگو (دو سو) — استاد از میز کارِ
 *  پیام‌ها، شاگرد از صفحهٔ خودش. هر پیوست از همان خطِ لولهٔ درایو می‌گذرد
 *  (استاد: sendDocumentToStudent — درایو + آینه + تلگرام + دفتر کل؛ شاگرد:
 *  recordWebUpload دور ۸۲) و فقط «جنس و نمایشش» این‌جا تعریف می‌شود.
 *
 *  این فایل «هستهٔ خالص» است (الگوی دورهای ۶۱/۷۰/۸۲/۸۵): هیچ I/O، هیچ
 *  Prisma، هیچ fetch — UI و مسیرهای API دور ۸۶ و تست‌های bun رویشان
 *  قفل می‌شوند:
 *
 *   • chatKindForMime  — MIME → جنسِ حباب (photo/voice/audio/video/document؛
 *                        قاموسِ تلگرامیِ همان ChatMessage.kind دور ۳۵)
 *   • isImage/isAudio/isVideoAttach — تصمیمِ رندر (mime مقدم بر kind است تا
 *                        ردیف‌های 'document'ِ ساده‌انگارانهٔ دور ۸۲ هم
 *                        عکس/صوتی درست رندر شوند)
 *   • attachLabel      — برچسبِ فارسیِ کارتِ پیوست
 *   • chatAttachmentUrl — لینکِ سروِ پیوست (استاد بی‌توکن، شاگرد با ?s=)
 *
 *  مرزِ فایل عمداً این‌جا بازنویسی نشد: هر دو سو همان webUploadFileErrorِ
 *  دور ۸۲ را می‌خوانند (سقف ۲۵ مگابایت + deny-list اجرایی/اسکریپت —
 *  round82-web-upload.test.ts) تا مرزِ «چت» و «ارسال سند» و «بارگذاری وب»
 *  یکی بماند؛ تستِ ارجاع در round86-chat-attach.test.ts همین را می‌بندد.
 */

/** جنسِ پیوستِ گفتگو — هم‌قاموسِ kindهای تلگرامیِ ثبت‌شده در ChatMessage */
export type ChatAttachKind = 'photo' | 'voice' | 'audio' | 'video' | 'document'

/** کدک‌های «ویس» — ضبطِ مرورگر (webm/opus) و ویسِ تلگرام (ogg/opus) */
const VOICE_MIME_HINTS: readonly string[] = ['ogg', 'webm', 'opus']

/**
 * MIME → جنسِ حبابِ چت. عکس‌ها photo؛ ویدیوها video؛ صوت‌هایِ بدونِ
 * نشانهٔ ویس audio؛ ویس‌ها (ogg/webm/opus) voice؛ بقیه document.
 * خالی/ناشناخته → document (کارتِ فایل — امن‌ترین پیش‌فرض).
 */
export function chatKindForMime(mimeType: string): ChatAttachKind {
  const m = (mimeType || '').toLowerCase()
  if (m.startsWith('image/')) return 'photo'
  if (m.startsWith('audio/')) {
    return VOICE_MIME_HINTS.some((h) => m.includes(h)) ? 'voice' : 'audio'
  }
  if (m.startsWith('video/')) return 'video'
  return 'document'
}

/**
 * تصمیمِ رندر — mime مقدم بر kind است (کلاینتِ قدیمی/ربات گاهی kind را
 * 'document' گذاشته ولی mime واقعی عکس/صدا را دارد). هر دو ورودی اختیاری‌اند.
 */
export function isImageAttach(
  kind: string | null | undefined,
  mime: string | null | undefined
): boolean {
  if (mime && mime.toLowerCase().startsWith('image/')) return true
  return kind === 'photo'
}

export function isAudioAttach(
  kind: string | null | undefined,
  mime: string | null | undefined
): boolean {
  if (mime && mime.toLowerCase().startsWith('audio/')) return true
  return kind === 'voice' || kind === 'audio'
}

export function isVideoAttach(
  kind: string | null | undefined,
  mime: string | null | undefined
): boolean {
  if (mime && mime.toLowerCase().startsWith('video/')) return true
  return kind === 'video'
}

/** برچسبِ فارسیِ کارتِ پیوست — هم‌قاموسِ inboxPreview چت‌استور */
export function attachLabel(kind: string | null | undefined): string {
  switch (kind) {
    case 'photo':
      return '📷 عکس'
    case 'voice':
      return '🎙 ویس'
    case 'audio':
      return '🎵 صدا'
    case 'video':
      return '🎬 ویدیو'
    default:
      return '📎 فایل'
  }
}

export interface ChatAttachmentUrlOpts {
  /** توکنِ پنلِ شاگرد — پیوستِ گفتگو با ?s= سرو می‌شود (استاد بی‌توکن) */
  token?: string | null
  /** true → هدرِ Content-Disposition: attachment (کارتِ دانلود) */
  download?: boolean
}

/**
 * لینکِ سروِ پیوستِ گفتگو: /api/messages/file?id=…[&s=…][&download=1]
 * ترتیبِ پارامترها پایدار است (id، بعد s، بعد download) — قفلِ تست.
 */
export function chatAttachmentUrl(id: string, opts: ChatAttachmentUrlOpts = {}): string {
  const qs = new URLSearchParams({ id })
  if (opts.token) qs.set('s', opts.token)
  if (opts.download) qs.set('download', '1')
  return `/api/messages/file?${qs.toString()}`
}
