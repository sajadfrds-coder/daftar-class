import { sendTelegramHtml, escapeTelegramHtml, type TgKeyboardButton, getTelegram } from './telegram'
import { logBotEvent } from './bot-stats'

/**
 * ربات نسخهٔ ۴ — نظرسنجی عمومی (۵۹):
 * sendPoll تلگرام به همهٔ شاگردان وصل‌شده. آرا خودکار در تلگرام جمع می‌شوند
 * و برای رأی‌دهنده‌ها نمایان‌اند.
 */

export interface PollSendItem {
  chatId: string
  ok: boolean
  error?: string
}


async function tgSendPoll(
  chatId: string,
  question: string,
  options: string[]
): Promise<{ ok: boolean; description?: string }> {
  // sendPoll باید مستقیم به Bot API برود — از اینجا فراخوان می‌کنیم
  const t = await getTelegram()
  if (!t?.botToken) return { ok: false, description: 'ربات تنظیم نشده است' }
  try {
    const res = await fetch(`https://api.telegram.org/bot${t.botToken}/sendPoll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        question: question.slice(0, 300),
        options: options.slice(0, 10).map((o) => o.slice(0, 100)),
        is_anonymous: true,
      }),
      signal: AbortSignal.timeout(10_000),
    })
    const json = (await res.json()) as { ok: boolean; description?: string }
    return { ok: Boolean(json.ok), description: json.description }
  } catch (e) {
    return { ok: false, description: `اتصال به تلگرام برقرار نشد (${(e as Error)?.name || 'network'})` }
  }
}

/** ارسال نظرسنجی به چند گفتگو — نتیجهٔ هر کدام جداگانه */
export async function sendTelegramPoll(
  chatIds: string[],
  question: string,
  options: string[]
): Promise<PollSendItem[]> {
  const results: PollSendItem[] = []
  const unique = [...new Set(chatIds)]
  for (let i = 0; i < unique.length; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 120))
    const r = await tgSendPoll(unique[i], question, options)
    results.push({ chatId: unique[i], ok: r.ok, error: r.description })
  }
  void logBotEvent({
    kind: 'info',
    title: `نظرسنجی عمومی ارسال شد (${results.filter((r) => r.ok).length}/${results.length})`,
    detail: question.slice(0, 150),
  })
  return results
}

// دور ۳۳ (مرحلهٔ ۲۸ ممیزی) — pollTextKeyboard حذف شد: مسیر جایگزینِ متنیِ
// نظرسنجی از نسخهٔ‌های قدیمی مانده بود و هیچ صداکننده‌ای نداشت (sendPoll واقعی
// در telegram.ts زنده است).

// پیام مستقیم (برای سازگاری) — از sendTelegramHtml اصلی استفاده می‌شود
void sendTelegramHtml
