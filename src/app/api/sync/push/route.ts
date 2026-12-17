import { NextResponse } from 'next/server'
import { ingestSyncPush, verifySyncPushAuth, syncMaxBodyBytes, type SyncPayload } from '@/lib/sync'

/**
 * دریافت push سینک از نمونهٔ دیگر.
 * مرحلهٔ ۱۸ ممیزی — مقاومت مسیر push:
 *  • احراز هویت امضادار (HMAC + timestamp + nonce) با verifySyncPushAuth؛
 *    مسیر قدیمیِ x-sync-secret فقط برای گذارِ نسخه داخل همان تابع می‌ماند —
 *    قبلاً route فقط راز قدیمی را می‌شناسد و مسیر امضا بلااستفاده بود.
 *  • سقف سایز بدنه (syncMaxBodyBytes) → ۴۱۳ با پیام روشن؛ payload کامل DB
 *    بی‌سقف بود. فرستندهٔ هم‌نسخه chunk می‌فرستد.
 *  • نسخهٔ payload: فقط v===15 — نسخهٔ قدیمی «با هشدار» اعمال می‌شد و echoهایش
 *    می‌توانست دادهٔ محلی را برگرداند؛ حالا رد می‌شود (هر دو نمونه با هم ارتقا می‌یابند).
 *  • throttle: بیش از ۳۰ push در دقیقه → ۴۲۹ (بیکنِ معیوب یا حلقهٔ push نگیرد).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// پنجرهٔ لغزان درون-پروسه‌ای — همتای سینک یکی است؛ آرایهٔ سراسری کافی است
const pushTimes: number[] = []
const PUSH_WINDOW_MS = 60_000
const PUSH_MAX_PER_WINDOW = 30

export async function POST(request: Request) {
  try {
    // throttle — قبل از خواندن بدنه (بزرگ‌ترین هزینه)؛ همهٔ درخواست‌ها می‌شمارند
    // (سیلِ 401/413 هم نباید بی‌مهار بماند)
    const now = Date.now()
    while (pushTimes.length > 0 && now - pushTimes[0] > PUSH_WINDOW_MS) pushTimes.shift()
    if (pushTimes.length >= PUSH_MAX_PER_WINDOW) {
      return NextResponse.json({ ok: false, error: 'rate-limited: بیش از ۳۰ push در دقیقه — یک دقیقه صبر کنید' }, { status: 429 })
    }
    pushTimes.push(now)

    // سقف سایز — قبل از parse بدنه
    const maxBytes = syncMaxBodyBytes()
    const rawBody = await request.text()
    if (Buffer.byteLength(rawBody) > maxBytes) {
      return NextResponse.json(
        { ok: false, error: `payload-too-large: بدنهٔ push ${Math.round(Buffer.byteLength(rawBody) / 1048576)}MB است؛ سقف ${Math.round(maxBytes / 1048576)}MB — همتای قدیمی باید به نسخهٔ chunking ارتقا یابد`, max: maxBytes },
        { status: 413 },
      )
    }

    // احراز هویت امضادار + گذار راز قدیمی
    const authErr = await verifySyncPushAuth(request, rawBody)
    if (authErr) {
      return NextResponse.json({ ok: false, error: `unauthorized: ${authErr}` }, { status: 401 })
    }

    const payload = JSON.parse(rawBody) as SyncPayload
    // مرحلهٔ ۱۸ ممیزی — رد نسخهٔ قدیمی به‌جای هشدار بی‌صدا
    if (!payload || payload.v !== 15 || !Array.isArray(payload.students)) {
      return NextResponse.json(
        { ok: false, error: `unsupported-payload: نسخهٔ ${payload?.v ?? 'نامشخص'} پذیرفته نمی‌شود — هر دو نمونه باید نسخهٔ ۱۵ باشند` },
        { status: 400 },
      )
    }
    const r = await ingestSyncPush(payload)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
