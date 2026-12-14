import { NextResponse } from 'next/server'
import { ingestSyncPush, verifySyncPushAuth, syncMaxBodyBytes, type SyncPayload } from '@/lib/sync'

/**
 * دریافت push سینک از نمونهٔ دیگر (ربات ↔ سایت، نسخهٔ ۱۴).
 *
 * دور ۲۳ (P1-7) — امنیت چندلایه:
 *  ۱) سقف حجم بدنه (پیش‌فرض ۲۵MB — env DK_SYNC_MAX_BYTES)
 *  ۲) امضای HMAC-SHA256 (x-sync-signature) روی «timestamp.nonce.body» +
 *     پنجرهٔ زمانی ۱۰ دقیقه + nonce یک‌بارمصرف (ضد replay) + مقایسهٔ constant-time
 *  ۳) مسیر قدیمی x-sync-secret فقط برای گذارِ ارتقای دو نمونه (constant-time) —
 *     با DK_SYNC_ALLOW_LEGACY=0 بسته می‌شود.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  try {
    // بدنه خام — امضا روی همین رشتهٔ دقیق کنترل می‌شود
    const rawBody = await request.text()
    if (rawBody.length > syncMaxBodyBytes()) {
      return NextResponse.json({ ok: false, error: 'too-large' }, { status: 413 })
    }
    const authError = await verifySyncPushAuth(request, rawBody)
    if (authError) {
      return NextResponse.json({ ok: false, error: authError }, { status: 401 })
    }
    let payload: SyncPayload
    try {
      payload = JSON.parse(rawBody) as SyncPayload
    } catch {
      return NextResponse.json({ ok: false, error: 'bad-json' }, { status: 400 })
    }
    if (!payload || (payload.v !== 14 && payload.v !== 15) || !Array.isArray(payload.students)) {
      return NextResponse.json({ ok: false, error: 'bad-payload' }, { status: 400 })
    }
    const r = await ingestSyncPush(payload)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
