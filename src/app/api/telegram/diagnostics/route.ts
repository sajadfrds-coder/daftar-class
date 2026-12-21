import { NextResponse } from 'next/server'
import { currentTeacher } from '@/lib/teachers'
import { botDiagnostics } from '@/lib/telegram-diagnostics'

/**
 * دور ۶۳ — تشخیصِ کاملِ ربات برای پنل استاد (همان دادهٔ /debug داخل تلگرام):
 * اتصال تلگرام، صف ارسال، مصرف امروز، p50/p95/max پاسخ‌گویی، شمار کندی‌ها و
 * خطاهای پردازش، حافظهٔ پروسه، چندتایی‌های دیتابیس، کهنگیِ نبضِ زمان‌بند
 * و ۵ خطای اخیر. همهٔ خواندن‌ها fail-soft هستند — این مسیر خودش هرگز خطا نمی‌دهد.
 */
export async function GET(request: Request) {
  try {
    const teacher = await currentTeacher(request).catch(() => null)
    if (!teacher) return NextResponse.json({ error: 'دسترسی استاد لازم است' }, { status: 401 })
    const d = await botDiagnostics()
    return NextResponse.json(d)
  } catch (e) {
    console.warn('[api/telegram/diagnostics] failed', e)
    return NextResponse.json({ error: 'جمع‌آوری سلامت الان ممکن نشد' }, { status: 503 })
  }
}
