import { NextResponse } from 'next/server'
import { getMetrics, resetMetrics, healthCheck } from '@/lib/core'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  const health = await healthCheck()
  return NextResponse.json({ ok: true, health, metrics: getMetrics() })
}

export async function DELETE() {
  resetMetrics()
  return NextResponse.json({ ok: true, message: 'Metrics reset' })
}
