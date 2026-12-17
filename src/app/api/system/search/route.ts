import { NextResponse } from 'next/server'
import { globalSearch } from '@/lib/search'
import { rateLimit } from '@/lib/core'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const q = searchParams.get('q') || ''

    const rl = rateLimit(`search:${q.slice(0, 20)}`, 30, 60_000)
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many requests', resetAt: rl.resetAt },
        { status: 429 }
      )
    }

    const results = await globalSearch(q)
    return NextResponse.json({ ok: true, query: q, results, count: results.length })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Error' }, { status: 500 })
  }
}
