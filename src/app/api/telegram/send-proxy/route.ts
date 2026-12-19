import { NextResponse } from 'next/server'
import { getTelegram } from '@/lib/telegram'
import { secureCompare } from '@/lib/secure-compare'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * پروکسی ارسال (نسخهٔ ۲۵) — ضد قطعیِ ارسالِ ربات:
 *
 * مشکل واقعی که حل می‌کند: گاهی نمونهٔ اصلی (سندباکس) به api.telegram.org
 * دسترسی ندارد (خطای شبکه/TypeError) و پیام‌ها در صف می‌مانَند. نسخهٔ ابری
 * (همیشه‌آنلاین) این مسیر را باز دارد — پس همان فراخوان از مسیر ابری می‌گذرد.
 *
 * امنیت:
 *  • هدر x-telegram-relay-secret باید با رمز مشترک تنظیمات یکی باشد (۴۰۱)
 *    (دور ۲۳: مقایسه زمان-ثابت)
 *  • فقط متدهای ارسالیِ JSON پاس می‌شوند — getUpdates/setWebhook ممنوع
 *    (تا صف آپدیت نسخهٔ اصلی به‌هم نریزد)
 *  • توکن از تنظیمات همان نمونهٔ پروکسی خوانده می‌شود — در لاگ چاپ نمی‌شود
 *
 * POST /api/telegram/send-proxy  { method, params }  → پاسخ خام Bot API
 */
// دور ۱۹: getChat اضافه شد — syncStudentChats پنلِ ابری هم از مسیر پروکسی جواب می‌گیرد
const ALLOWED = /^(sendMessage|editMessageText|editMessageCaption|editMessageReplyMarkup|answerCallbackQuery|sendChatAction|deleteMessage|sendPoll|stopPoll|setMyCommands|getMe|getChat|pinChatMessage|unpinChatMessage)$/

export async function POST(request: Request) {
  try {
    const t = await getTelegram()
    if (!t?.botToken || !t.webhookSecret) return new NextResponse(null, { status: 503 })
    const provided = request.headers.get('x-telegram-relay-secret') || ''
    if (!secureCompare(provided, t.webhookSecret)) return new NextResponse(null, { status: 401 })

    let body: { method?: string; params?: Record<string, unknown> }
    try {
      body = (await safeJson<Record<string, any>>(request)) as { method?: string; params?: Record<string, unknown> }
    } catch {
      return NextResponse.json({ ok: false, description: 'bad body' }, { status: 400 })
    }
    const method = String(body.method || '')
    const params = body.params && typeof body.params === 'object' ? body.params : {}
    if (!ALLOWED.test(method)) {
      return NextResponse.json({ ok: false, description: 'method not allowed' }, { status: 403 })
    }

    // ارسال مستقیم به تلگرام — بدون گذر از tg() تا حلقهٔ بی‌نهایت نشود
    const res = await fetch(`https://api.telegram.org/bot${t.botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(14_000),
      cache: 'no-store',
    })
    const json = (await res.json().catch(() => ({ ok: false, description: 'پاسخ نامعتبر' }))) as unknown
    return NextResponse.json(json, { headers: { 'cache-control': 'no-store' } })
  } catch (e) {
    console.error('[send-proxy] failed', e instanceof Error ? e.message : e)
    return NextResponse.json({ ok: false, description: 'proxy error' }, { status: 502 })
  }
}
