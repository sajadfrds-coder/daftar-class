import { NextResponse } from 'next/server'
import { currentTeacher } from '@/lib/teachers'
import { listBotEvents } from '@/lib/bot-stats'

/**
 * لاگ رویدادهای ربات (۸۷) + گزارش غریبه‌ها (۸۵):
 * GET /api/telegram/events?kind=stranger|command|callback|...&take=60
 */
export async function GET(request: Request) {
  try {
    const teacher = await currentTeacher(request).catch(() => null)
    if (!teacher) return NextResponse.json({ error: 'دسترسی استاد لازم است' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const kind = (searchParams.get('kind') || '').trim() || undefined
    const take = Math.min(200, Math.max(1, parseInt(searchParams.get('take') || '60', 10) || 60))
    const events = await listBotEvents({ kind, take })
    return NextResponse.json({ events })
  } catch (e) {
    console.error('GET /api/telegram/events error', e)
    return NextResponse.json({ error: 'خطا در دریافت رویدادها' }, { status: 500 })
  }
}
