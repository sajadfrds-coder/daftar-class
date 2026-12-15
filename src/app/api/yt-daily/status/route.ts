import { NextResponse } from 'next/server'
import { getProgressOverview } from '@/lib/yt-daily'

/**
 * وضعیت کامل ماژول Daily YouTube Assignment.
 * GET /api/yt-daily/status
 *
 * برمی‌گرداند: config, auth, currentEpisode, nextEpisode, totalEpisodes, sentCount, remainingCount, lastLog
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  try {
    const overview = await getProgressOverview()
    return NextResponse.json({ ok: true, overview })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'خطای دریافت وضعیت'
    console.error('GET /api/yt-daily/status error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
