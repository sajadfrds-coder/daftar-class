/**
 * chat-pins — دور ۶۹: پین پیام‌های مهم، جست‌وجوی گفتگو و حذف نرم.
 *
 * چت v۲ (دور ۳۵) تاریخچه و رسید خواندن داشت؛ چیزهایی که کم بود:
 *   • پین — پیام‌های مرجع (لینک درس، تکلیف، اطلاعیه) بالای گفتگو می‌مانند
 *     و در موج پیام‌ها گم نمی‌شوند.
 *   • جست‌وجو — پیدا کردن «آن پیامِ قدیمی» بدون اسکرول دستی.
 *   • حذف نرم — پیام اشتباهی/حساس از همهٔ نماها می‌رود ولی ردیف با body
 *     می‌ماند تا سینک دو-جهته چیزی از دست ندهد (الگوی سنگ‌مزارِ دور ۶،
 *     ولی در سطح ردیف: «حذف» یعنی مُهر deletedAt، نه DELETE FROM).
 *
 * نکتهٔ سینک: مثل بقیهٔ ستون‌های ChatMessage، پین/حذف روی نمونهٔ مقابل هم
 * با push/pull ردیف‌های ChatMessage (updatedAt-based LWW) هم‌گرا می‌شود.
 *
 * نکتهٔ SQLite: `contains` در Prisma روی SQLite به بزرگی‌وفروختنیِ حرف حساس است
 * و `mode: 'insensitive'` پشتیبانی نمی‌شود؛ جست‌وجو روی پنجرهٔ اخیر (۵۰۰ پیام
 * آخر) با فیلتر JS انجام می‌شود — در مقیاس یک کلاس، دقیق و بدون فهرست‌سازی سنگین.
 */
import { db } from '@/lib/db'

/** پین/برداشتن پین یک پیام — idempotent. true = ثبت شد */
export async function setChatPin(id: string, pinned: boolean): Promise<boolean> {
  try {
    await db.chatMessage.update({
      where: { id },
      data: { pinned, pinnedAt: pinned ? new Date() : null },
      select: { id: true },
    })
    return true
  } catch (e) {
    console.warn('[chat-pins] pin failed:', e instanceof Error ? e.message : e)
    return false
  }
}

/** پیام‌های پین‌شدهٔ یک گفتگو — تازه‌ترین پین بالاتر؛ حذف‌شده‌ها نمی‌آیند */
export async function pinnedChatMessages(studentId: string, take = 20) {
  try {
    return await db.chatMessage.findMany({
      where: { studentId, pinned: true, deletedAt: null },
      orderBy: [{ pinnedAt: 'desc' }, { id: 'desc' }],
      take,
      select: {
        id: true, sender: true, body: true, kind: true,
        pinnedAt: true, createdAt: true,
      },
    })
  } catch (e) {
    console.warn('[chat-pins] pins failed:', e instanceof Error ? e.message : e)
    return []
  }
}

/**
 * حذف نرم یک پیام — «چه کسی» ثبت می‌شود. body نمی‌سوزد (تاریخچهٔ حوادث و
 * سینکِ نمونهٔ مقابل سالم می‌ماند)؛ فقط نماها آن را مثل «حذف‌شده» می‌بینند.
 */
export async function softDeleteChatMessage(id: string, by: 'teacher' | 'student'): Promise<boolean> {
  try {
    await db.chatMessage.update({
      where: { id },
      data: { deletedAt: new Date(), deletedBy: by },
      select: { id: true },
    })
    return true
  } catch (e) {
    console.warn('[chat-pins] soft delete failed:', e instanceof Error ? e.message : e)
    return false
  }
}

/** خروجی فشردهٔ جست‌وجو — بدون بار اضافه برای لیستِ نتایج */
export interface ChatSearchHit {
  id: string
  sender: string
  body: string
  kind: string
  createdAt: Date
}

/**
 * جست‌وجوی متنی بی‌حساس‌به‌حرف در گفتگو (پنجرهٔ ۵۰۰ پیام آخر).
 * خالی‌بودن عبارت = نتیجهٔ خالی؛ حذف‌شده‌ها از نتایج کنار می‌روند.
 */
export async function searchChatMessages(studentId: string, q: string, take = 50): Promise<ChatSearchHit[]> {
  const needle = q.trim().toLowerCase()
  if (!needle) return []
  try {
    const rows = await db.chatMessage.findMany({
      where: { studentId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
      select: { id: true, sender: true, body: true, kind: true, createdAt: true, deletedAt: true },
    })
    return rows
      .filter((r) => !r.deletedAt && (r.body || '').toLowerCase().includes(needle))
      .slice(0, take)
      .map(({ id, sender, body, kind, createdAt }) => ({ id, sender, body, kind, createdAt }))
  } catch (e) {
    console.warn('[chat-pins] search failed:', e instanceof Error ? e.message : e)
    return []
  }
}
