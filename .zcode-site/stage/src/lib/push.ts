import * as webpush from 'web-push'
import { db } from '@/lib/db'
import { getSetting, setSetting } from '@/lib/settings'

/**
 * اعلان مرورگر (Web Push) برای استاد — تحویل جدید، جلسهٔ نزدیک و…
 * بدون نیاز به باز بودن برنامه؛ روی گوشی و کامپیوتر (کروم/فایرفاکس/سافاری).
 */

interface VapidKeys {
  publicKey: string
  privateKey: string
}

let vapidConfigured = false

async function ensureVapid(): Promise<VapidKeys> {
  let keys = await getSetting<VapidKeys>('vapidKeys')
  if (!keys?.publicKey || !keys?.privateKey) {
    const generated = webpush.generateVAPIDKeys()
    keys = { publicKey: generated.publicKey, privateKey: generated.privateKey }
    await setSetting('vapidKeys', keys)
  }
  if (!vapidConfigured) {
    webpush.setVapidDetails('mailto:teacher@daftar-kelass.local', keys.publicKey, keys.privateKey)
    vapidConfigured = true
  }
  return keys
}

/** کلید عمومی — برای subscribe شدن مرورگر استاد */
export async function getVapidPublicKey(): Promise<string> {
  const keys = await ensureVapid()
  return keys.publicKey
}

export interface PushMessage {
  title: string
  body: string
  /** مسیر صفحه‌ای که با کلیک روی اعلان باز شود */
  url?: string
}

/** ارسال اعلان به اشتراک‌های استاد — دور ۱۲: قلمرو چند-استادی.
 * teacherId بستهٔ استادِ صاحبِ رویداد است؛ اشتراک‌های او + اشتراک‌های قدیمیِ
 * بدون مالک (teacherId=null — پیش از دور ۱۲) اطلاع‌رسانی می‌شوند.
 * بدون teacherId همه می‌گیرند (رفتار قدیمی برای رویدادهای بدون استاد). */
export async function sendPushToTeachers(message: PushMessage, teacherId?: string | null): Promise<number> {
  await ensureVapid()
  let subs: { id: string; endpoint: string; p256dh: string; auth: string }[]
  try {
    subs = await db.pushSubscription.findMany(
      teacherId
        ? { where: { OR: [{ teacherId }, { teacherId: null }] } }
        : undefined
    )
  } catch {
    return 0
  }
  if (subs.length === 0) return 0

  let delivered = 0
  await Promise.allSettled(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(message),
          { TTL: 24 * 3600 }
        )
        delivered += 1
      } catch (e: unknown) {
        const status = (e as { statusCode?: number })?.statusCode
        // اشتراک منقضی‌شده حذف می‌شود
        if (status === 404 || status === 410) {
          await db.pushSubscription.delete({ where: { id: s.id } }).catch(() => {})
        }
      }
    })
  )
  return delivered
}
