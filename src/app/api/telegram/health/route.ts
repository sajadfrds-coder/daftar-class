import { NextResponse } from 'next/server'
import { currentTeacher } from '@/lib/teachers'
import {
  getTelegram,
  getWebhookStatus,
  isPublicDeploy,
  telegramWebhookActiveLive,
  pollHealthInfo,
} from '@/lib/telegram'
import { relayHealthInfo } from '@/lib/telegram-ha'
import { outboxPendingCount, getBotUsage, listBotEvents } from '@/lib/bot-stats'
import { db } from '@/lib/db'

/**
 * سلامت ربات (۹۱) — برای پنل استاد:
 * وضعیت وب‌هوک/رله/صف اعلان، آمار مصرف API، آخرین خطاها و سوئیچ‌های HA.
 */
export async function GET(request: Request) {
  try {
    const teacher = await currentTeacher(request).catch(() => null)
    if (!teacher) return NextResponse.json({ error: 'دسترسی استاد لازم است' }, { status: 401 })

    const [tg, webhook] = await Promise.all([getTelegram(), getWebhookStatus()])
    if (!tg?.botToken) {
      return NextResponse.json({ configured: false })
    }

    const [outbox, usage, recentErrors, haEvents, connected, parentsConnected, scheduled] = await Promise.all([
      outboxPendingCount(),
      getBotUsage(7),
      listBotEvents({ kind: 'error', take: 5 }),
      listBotEvents({ kind: 'ha', take: 5 }),
      db.student.count({ where: { archived: false, telegramChatId: { not: null } } }).catch(() => 0),
      db.student.count({ where: { archived: false, parentChatId: { not: null } } }).catch(() => 0),
      db.scheduledMessage.count({ where: { sentAt: null } }).catch(() => 0),
    ])

    const relay = relayHealthInfo()
    const lastEvents = await listBotEvents({ take: 8 })
    // دور ۲۹ — سلامت اتصالِ ربات به تلگرام (ردگیری کوری) + pollAllowed زنده:
    // قبلاً webhookUrlِ ذخیره‌شده در DB چک می‌شد و با حذف/اضافهٔ دستیِ وب‌هوک
    // در تلگرام، مقدار پنل کهنه می‌ماند.
    const poll = pollHealthInfo()
    const liveWebhook = await telegramWebhookActiveLive().catch(() => null)

    return NextResponse.json({
      configured: true,
      mode: isPublicDeploy() ? 'public' : 'main',
      // دور ۵۳ — آیا ربات استاد را می‌شناسد؟ (گفتگوی استاد قفل شده؟)
      teacherBound: Boolean(tg.teacherChatId),
      pollAllowed: !isPublicDeploy() && liveWebhook !== true,
      webhook: {
        active: webhook.active,
        url: webhook.url,
        pendingCount: webhook.pendingCount,
        lastError: webhook.lastError,
        lastErrorAt: webhook.lastErrorAt,
      },
      liveWebhookActive: liveWebhook,
      poll: {
        failStreak: poll.failStreak,
        blindForMs: poll.blindForMs,
        lastOkAt: poll.lastOkAt ? new Date(poll.lastOkAt).toISOString() : null,
        blind: poll.failStreak >= 3,
      },
      relay: {
        target: tg.relayUrl || null,
        lastOkAt: relay.lastOkAt ? new Date(relay.lastOkAt).toISOString() : null,
        failStreak: relay.failStreak,
        healthy: relay.lastOkAt == null ? null : Date.now() - relay.lastOkAt < 15 * 60_000,
      },
      outbox: { pending: outbox },
      scheduled: { pending: scheduled },
      usage,
      connected,
      parentsConnected,
      recentErrors,
      haEvents,
      lastEvents,
    })
  } catch (e) {
    console.error('GET /api/telegram/health error', e)
    return NextResponse.json({ error: 'خطا در دریافت سلامت ربات' }, { status: 500 })
  }
}
