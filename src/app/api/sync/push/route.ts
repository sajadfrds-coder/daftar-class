import { NextResponse } from 'next/server'
import { getSetting } from '@/lib/settings'
import { ingestSyncPush, type SyncPayload } from '@/lib/sync'
import { secureCompare } from '@/lib/secure-compare'

/**
 * دریافت push سینک از نمونهٔ دیگر (ربات ↔ سایت، نسخهٔ ۱۴).
 * امنیت: هدر x-sync-secret باید با webhookSecret تلگرام یکی باشد
 * (دور ۲۳: مقایسه زمان-ثابت).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request) {
  try {
    const secret = await getSetting<{ webhookSecret?: string | null }>('telegram')
    const provided = request.headers.get('x-sync-secret') || ''
    if (!secret?.webhookSecret || !secureCompare(provided, secret.webhookSecret)) {
      return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
    }
    const payload = (await request.json()) as SyncPayload
    if (!payload || (payload.v !== 14 && payload.v !== 15) || !Array.isArray(payload.students)) {
      return NextResponse.json({ ok: false, error: 'bad-payload' }, { status: 400 })
    }
    const r = await ingestSyncPush(payload)
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'خطا' }, { status: 500 })
  }
}
