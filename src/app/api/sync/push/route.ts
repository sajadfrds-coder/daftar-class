import { NextResponse } from 'next/server'
import { ingestSyncPush, verifySyncPushAuth, syncMaxBodyBytes, type SyncPayload } from '@/lib/sync'

/**
 * دریافت push سینک از نمونهٔ دیگر (ربات ↔ سایت، نسخهٔ ۱۴).
 *
 * اپدیت فوق‌سنگین — دور امنیت سینک فعال شد:
 *  • بدنه خام یک‌بار خوانده می‌شود؛ محدودیت حجم (syncMaxBodyBytes، پیش‌فرض ۲۵MB → 413)
 *  • اعتبارسنجی کامل verifySyncPushAuth: مسیر امین (x-sync-signature HMAC + timestamp
 *    + nonce ضد replay) و مسیر قدیمی (x-sync-secret مقایسه زمان-ثابت) برای گذار.
 *  قبلاً این دو گارد در sync.ts صادر شده بودند اما هیچ‌وقت صدا زده نمی‌شدند:
 *  هر push ضبط‌شده تا ابد قابل replay بود و بدنهٔ چندصد مگابایتی هم پذیرفته می‌شد.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const AUTH_STATUS: Record<string, number> = {
  'no-key': 503,
  'legacy-disabled': 401,
  'unauthorized': 401,
  'stale-timestamp': 401,
  'bad-nonce': 401,
  'bad-signature': 401,
  'replayed': 401,
}

export async function POST(request: Request) {
  try {
    // ۱) خواندن یک‌بارهٔ بدنهٔ خام — محاسبهٔ امضا روی رشتهٔ خام لازم است، نه JSON.parse
    const rawBody = await request.text()
    if (Buffer.byteLength(rawBody, 'utf8') > syncMaxBodyBytes()) {
      return NextResponse.json({ ok: false, error: 'too-large' }, { status: 413 })
    }

    // ۲) گارد اعتبارسنجی (امضا/زمان/nonce/راز قدیمی) — null یعنی معتبر
    const authErr = await verifySyncPushAuth(request, rawBody)
    if (authErr) {
      return NextResponse.json({ ok: false, error: authErr }, { status: AUTH_STATUS[authErr] ?? 401 })
    }

    // ۳) پارس اعتبارسنجی‌شدهٔ payload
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
