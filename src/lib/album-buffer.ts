/**
 * دور ۳۸ — بافر آلبوم (media_group_id)
 * تلگرام هر عضوِ یک آلبوم را یک update جدا می‌فرستد (۵ عکس = ۵ update در چند
 * میلی‌ثانیه). قبلاً هر update جداگانه پردازش می‌شد: ۵ سربرگ، ۵ فوروارد،
 * ۵ کیبورد و ۵ شمارشِ اسپم‌گیت. این بافر اجزای هم‌گروه را ۱.۵ ثانیه جمع
 * می‌کند و یک update تجمیعی می‌سازد:
 *   • albumMedia: همهٔ file_idها با message_id خودشان (مُهر ریپلای/ویرایش)
 *   • text: کپشن آلبوم (کپشنِ آخرین پیامِ حامل کپشن — تلگرام فقط یک پیام
 *     می‌تواند کپشن داشته باشد)
 *   • albumCaptionMsgId: message_id پیام کپشن‌دار — کلید ویرایش آلبوم
 *   • srcMsgId همان پیام کپشن‌دار است تا ویرایش کپشن همان ردیف را به‌روزرسانی کند
 *
 * پیام‌های بدون media_group_id (تک‌رسانه یا متن) دست‌نخورده رد می‌شوند —
 * رفتار دور ۳۶/۳۷ عیناً حفظ شده است.
 */

/** یک آلبومِ در حال جمع‌شدن */
interface AlbumBuffer {
  /** update تجمیعی که با هر عضو تازه غنی می‌شود */
  merged: TelegramUpdate
  /** message_id همهٔ اعضا به ترتیب رسیدن */
  messageIds: number[]
  /** message_id پیامِ حامل کپشن (اگر کپشنی باشد) */
  captionMsgId?: number
  timer: ReturnType<typeof setTimeout> | null
}

/** پنجرهٔ تجمیع: تلگرام اعضای آلبوم معمولاً در چند ده میلی‌ثانیه می‌رسد؛
 *  ۱.۵ ثانیه حاشیهٔ امن برای اینترنت کند و آلبوم‌های بزرگ است. */
const ALBUM_WINDOW_MS = 1500
/** سقف اعضای هر آلبوم — سقف خود تلگرام (sendMediaGroup) ۱۰ است */
const ALBUM_MAX = 10

const albumBuffers = new Map<string, AlbumBuffer>()

type TelegramUpdate = import('./telegram').TelegramUpdate

/**
 * اگر این update عضوی از آلبوم است، در بافر جمع می‌شود و null برمی‌گرداند
 * (فراخوان باید همین‌جا متوقف شود — پیامِ تجمیعی بعداً از مسیر عادی می‌آید).
 * اگر update آلبومی نبود، عیناً برمی‌گردد تا پردازش عادی ادامه یابد.
 * وقتی پنجرهٔ تجمیع بسته شد، update تجمیعی با `deliver` به همان مسیر
 * پردازشیِ پیامِ اول برمی‌گردد.
 */
export function absorbAlbum(
  u: TelegramUpdate,
  deliver: (merged: TelegramUpdate) => Promise<void>
): TelegramUpdate | null {
  // فقط رسانهٔ فایل‌دار آلبوم می‌سازد؛ متن/موقعیت/مخاطب/نظرسنجی/ویرایش دست‌نخورده
  if (!u.mediaGroupId || !u.media || u.isEdit) return u

  const key = `${u.chatId}:${u.mediaGroupId}`
  const existing = albumBuffers.get(key)

  // عضو اولِ گروه: بافر تازه + تایمر پنجره
  if (!existing) {
    const buf: AlbumBuffer = {
      merged: { ...u, albumMedia: [{ ...u.media, messageId: u.messageId! }] },
      messageIds: [u.messageId!],
      captionMsgId: u.text ? u.messageId : undefined,
      timer: null,
    }
    buf.timer = setTimeout(() => flushAlbum(key, deliver), ALBUM_WINDOW_MS)
    albumBuffers.set(key, buf)
    return null
  }

  // عضو بعدی: ادغام در بافر
  existing.messageIds.push(u.messageId!)
  if (u.text && existing.captionMsgId == null) {
    existing.captionMsgId = u.messageId
    existing.merged.text = u.text
  }
  if (existing.merged.albumMedia && existing.merged.albumMedia.length < ALBUM_MAX) {
    existing.merged.albumMedia.push({ ...u.media, messageId: u.messageId! })
  }
  // اولین message_id عضوِ بافرشده به‌عنوان شناسهٔ مبنا می‌ماند (پیام کپشن‌دار
  // می‌تواند عضو دوم باشد — albumCaptionMsgId کلید ویرایش است، نه messageId)
  return null
}

/** بستن پنجرهٔ تجمیع: update تجمیعی را به مسیر پردازش برمی‌گرداند */
function flushAlbum(key: string, deliver: (merged: TelegramUpdate) => Promise<void>): void {
  const buf = albumBuffers.get(key)
  if (!buf) return
  albumBuffers.delete(key)
  // srcMsgId باید پیامِ کپشن‌دار باشد تا ویرایشِ کپشن همان ردیف را پیدا کند
  const merged = buf.merged
  merged.albumCaptionMsgId = buf.captionMsgId ?? buf.messageIds[buf.messageIds.length - 1]
  if (buf.captionMsgId != null) merged.messageId = buf.captionMsgId
  // رسانهٔ «اصلی» merge همان رسانهٔ کپشن‌دار است (یا عضو اول) — مسیرهای
  // تک‌رسانه‌ای (fallback) با همین کار می‌کنند
  void deliver(merged)
}

/** آزمون/ابزار: تعداد بافرهای باز (پایش نشت) */
export function openAlbumBuffers(): number {
  return albumBuffers.size
}
