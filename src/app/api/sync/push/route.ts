import { NextResponse } from 'next/server'
import { ingestSyncPush, verifySyncPushAuth, syncMaxBodyBytes, type SyncPayload } from '@/lib/sync'
import { rateLimit } from '@/lib/core'
import { errorResponse } from '@/lib/rbac'

/**
 * دریافت push سینک از نمونهٔ دیگر (ربات ↔ سایت).
 *
 * دور ۳۲ (مرحلهٔ ۱۸ ممیزی) — سه ترمیم هم‌زمان:
 *  ۱. اعتبارسنجی از مسیر واحدِ امین `verifySyncPushAuth`:
 *     امضای HMAC (x-sync-signature/ts/nonce) + ضد-replay + مسیر گذارِ
 *     x-sync-secret قدیمی. قبلاً این route فقط راز قدیمی را چک می‌کرد و
 *     لایهٔ امضایی که فرستنده می‌ساخت سمت گیرنده اصلاً بررسی نمی‌شد
 *     (قابل replay، و با چرخش webhookSecret سینک نمی‌مُرد چون راز قدیمی می‌ماند).
 *  ۲. سقف سایز بدنه از helper واحد syncMaxBodyBytes (پیش‌فرض ۲۵MB،
 *     env DK_SYNC_MAX_BYTES): پوشِ جدول‌های بی‌پنجره می‌تواند چند ده
 *     مگابایت شود → 413 با پیام روشن.
 *  ۳. پذیرش نسخه‌ها به‌جای لیست سفت: v>=14 اعمال می‌شود (ingest خودش
 *     LWW/onlyNew نسخه‌ها را می‌فهمد) — قبلاً بالا آوردن نسخهٔ payload
 *     سمت فرستنده، گیرنده را فوراً می‌شکست.
 *
 * دور ۳۳ (مرحلهٔ ۳۰ ممیزی) — throttling: بیکن سالم هر ۵ ثانیه حداکثر یک
 * پوش می‌فرستد، پس ۱۲/دقیقه خط پایه است؛ سقف ۶۰/دقیقه (برای failover و
 * جبران عقب‌ماندگی) فقط حلقه‌ی بی‌پایانِ پوشِ خراب را می‌بندد (مثلاً
 * payload بزرگ هر ۵ ثانیه با 413) بدون آنکه همگرایی عادی را زمین بزند.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  try {
    // دور ۳۳ — نرخ per-IP: با replay/loop خراب، DB زیر بار applyهای تکراری می‌رفت
    const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'
    const rl = rateLimit(`sync-push:${ip}`, 60, 60_000)
    if (!rl.allowed) {
      return NextResponse.json(
        { ok: false, error: 'rate-limited', detail: `سقف push سینک: ۶۰ در دقیقه — تا ${new Date(rl.resetAt).toISOString()} دوباره تلاش کن` },
        { status: 429, headers: { 'retry-after': String(Math.max(1, Math.ceil((rl.resetAt - Date.now()) / 1000))) } }
      )
    }
    const raw = await request.text()
    if (raw.length > syncMaxBodyBytes()) {
      return NextResponse.json(
        { ok: false, error: 'payload-too-large', detail: `بدنهٔ push سینک بیش از سقف است (${Math.round(syncMaxBodyBytes() / 1024 / 1024)}MB) — پنجره/سقف جدول‌ها را در buildSyncPayload کوچک کنید یا DK_SYNC_MAX_BYTES را بالا ببرید` },
        { status: 413 }
      )
    }
    // دور ۳۲ — مسیر واحد اعتبار: امضا (ترجیحی) یا راز گذار؛ 401 با کد دقیق
    const authErr = await verifySyncPushAuth(request, raw)
    if (authErr) {
      return NextResponse.json({ ok: false, error: `unauthorized:${authErr}` }, { status: 401 })
    }
    let payload: SyncPayload
    try {
      payload = JSON.parse(raw) as SyncPayload
    } catch {
      return NextResponse.json({ ok: false, error: 'bad-json' }, { status: 400 })
    }
    if (!payload || typeof payload.v !== 'number' || payload.v < 14 || !Array.isArray(payload.students)) {
      return NextResponse.json({ ok: false, error: 'bad-payload' }, { status: 400 })
    }
    const r = await ingestSyncPush(payload)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  } catch (e) {
    return errorResponse(e, { scope: 'POST /api/sync/push', extra: { ok: false } })
  }
}
