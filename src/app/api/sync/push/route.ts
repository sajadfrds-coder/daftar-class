import { NextResponse } from 'next/server'
import { ingestSyncPush, verifySyncPushAuth, syncMaxBodyBytes, type SyncPayload } from '@/lib/sync'

/**
 * دریافت push سینک از نمونهٔ دیگر (ربات ↔ سایت).
 *
 * مرحلهٔ ۱۸ ممیزی (ادغام دور ۳۲) — مقاومت مسیر push:
 *  ۱. احراز هویت از مسیر واحدِ امین `verifySyncPushAuth`:
 *     امضای HMAC (x-sync-signature/ts/nonce) + ضد-replay + مسیر گذارِ
 *     x-sync-secret قدیمی. قبلاً route فقط راز قدیمی را چک می‌کرد و
 *     لایهٔ امضای فرستنده سمت گیرنده اصلاً بررسی نمی‌شد.
 *  ۲. سقف سایز بدنه از helper واحد syncMaxBodyBytes (پیش‌فرض ۸MiB،
 *     env DK_SYNC_MAX_BYTES) — با Buffer.byteLength نه raw.length
 *     (متن فارسی در UTF-8 تا ۳ برابرِ length واحد دارد) و قبل از parse:
 *     payload-too-large → ۴۱۳ با پیام روشن. سقف عمداً زیر آستانهٔ برشِ
 *     بدنهٔ زیرساخت (~۱۰MiB) است وگرنه بدنهٔ بزرگ 500 مبهم می‌گرفت.
 *     فرستندهٔ هم‌نسخه با همین سقف chunk می‌فرستد (buildSyncChunks).
 *  ۳. پذیرش نسخه‌ها بازه‌ای (دور ۳۲): v>=14 اعمال می‌شود (ingest خودش
 *     LWW/onlyNew نسخه‌ها را می‌فهمد) — بالا بردن نسخهٔ فرستنده گیرنده را
 *     نمی‌شکند؛ فقط payload بی‌شکل رد می‌شود.
 *  ۴. throttle: بیش از ۳۰ push در دقیقه → ۴۲۹؛ همهٔ درخواست‌ها می‌شمارند
 *     (سیلِ 401/413 هم نباید بی‌مهار بماند).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// پنجرهٔ لغزان درون-پروسه‌ای — همتای سینک یکی است؛ آرایهٔ سراسری کافی است
const pushTimes: number[] = []
const PUSH_WINDOW_MS = 60_000
const PUSH_MAX_PER_WINDOW = 30

export async function POST(request: Request) {
  try {
    // throttle — قبل از خواندن بدنه (بزرگ‌ترین هزینه)
    const now = Date.now()
    while (pushTimes.length > 0 && now - pushTimes[0] > PUSH_WINDOW_MS) pushTimes.shift()
    if (pushTimes.length >= PUSH_MAX_PER_WINDOW) {
      return NextResponse.json({ ok: false, error: 'rate-limited: بیش از ۳۰ push در دقیقه — یک دقیقه صبر کنید' }, { status: 429 })
    }
    pushTimes.push(now)

    // سقف سایز — قبل از parse بدنه؛ بر حسب بایت (متن فارسی ≠ length)
    const maxBytes = syncMaxBodyBytes()
    const rawBody = await request.text()
    if (Buffer.byteLength(rawBody) > maxBytes) {
      return NextResponse.json(
        { ok: false, error: 'payload-too-large', detail: `بدنهٔ push ${Math.round(Buffer.byteLength(rawBody) / 1048576)}MB است؛ سقف ${Math.round(maxBytes / 1048576)}MB — فرستندهٔ هم‌نسخه باید chunk بفرستد یا DK_SYNC_MAX_BYTES بالا برود`, max: maxBytes },
        { status: 413 },
      )
    }

    // مسیر واحد اعتبار: امضا (ترجیحی) یا راز گذار؛ 401 با کد دقیق
    const authErr = await verifySyncPushAuth(request, rawBody)
    if (authErr) {
      return NextResponse.json({ ok: false, error: `unauthorized:${authErr}` }, { status: 401 })
    }

    const payload = JSON.parse(rawBody) as SyncPayload
    if (!payload || !(payload.v >= 14) || !Array.isArray(payload.students)) {
      return NextResponse.json({ ok: false, error: 'bad-payload' }, { status: 400 })
    }
    const r = await ingestSyncPush(payload)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
