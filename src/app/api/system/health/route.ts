import { NextResponse } from 'next/server'
import { healthCheck, getMetrics, getBreakerStatus } from '@/lib/core'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  const health = await healthCheck()
  return NextResponse.json({
    ok: health.ok,
    health,
    metrics: getMetrics(),
    breakers: getBreakerStatus(),
  }, { status: health.ok ? 200 : 503 })
}
