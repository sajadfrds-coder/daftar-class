import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { sendSessionConfirmation, resetSessionConfirmation } from '@/lib/telegram'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل

interface Params {
  params: Promise<{ id: string }>
}

/**
 * ارسال/بازنشانی درخواست تایید وقت کلاس به تلگرام شاگرد.
 *
 *  { action: 'send' }   ← کارت کلاس با دکمه‌های «تایید / نمی‌توانم / پیشنهاد زمان»
 *  { action: 'reset' }  ← پاک‌کردن وضعیت تایید (برای ارسال دوباره)
 *
 * پاسخ شاگرد خودکار ثبت می‌شود و به گفتگوی استاد اطلاع می‌رسد.
 */
export async function POST(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const { id } = await params
    const body = await request.json().catch(() => ({} as Record<string, unknown>))
    const action = String(body.action || 'send')

    if (action === 'reset') {
      await resetSessionConfirmation(id)
      void kickSync() // سینک فوری: وضعیت تایید پاک‌شده به نمونهٔ دیگر می‌رود
      return NextResponse.json({ ok: true })
    }

    const r = await sendSessionConfirmation(id)
    if (!r.ok) {
      return NextResponse.json({ error: r.errorFa || 'ارسال درخواست تایید ناموفق بود' }, { status: 400 })
    }
    void kickSync() // سینک فوری: کارت تایید/وضعیت جلسه به نمونهٔ دیگر می‌رود
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('POST /api/sessions/[id]/confirm error', e)
    return NextResponse.json({ error: 'ارسال درخواست تایید ناموفق بود' }, { status: 500 })
  }
}
