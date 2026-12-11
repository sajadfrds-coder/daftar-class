import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { sendTaskToTelegram, askTaskTime } from '@/lib/telegram'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل

interface Params {
  params: Promise<{ id: string }>
}

/**
 * ارسال تکلیف از طریق ربات تلگرام:
 *
 *  { action: 'send' }    ← کارت تکلیف (عنوان + چک‌لیست + مهلت) با دکمهٔ لینکِ
 *                           صفحهٔ شاگرد و دکمهٔ «چقدر زمان گذاشتم؟»
 *  { action: 'askTime' } ← فقط پرسش زمانِ همین تکلیف (دکمه‌های سریع + عدد دلخواه)
 *
 * زمان اعلام‌شدهٔ شاگرد جداگانه روی همین تکلیف ثبت می‌شود و به استاد اطلاع می‌رسد.
 */
export async function POST(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const { id } = await params
    const body = await request.json().catch(() => ({} as Record<string, unknown>))
    const action = String(body.action || 'send')

    if (action === 'askTime') {
      const r = await askTaskTime(id)
      if (!r.ok) return NextResponse.json({ error: r.errorFa || 'ارسال پرسش زمان ناموفق بود' }, { status: 400 })
      void kickSync() // سینک فوری: کارت/وضعیت تایمرِ تکلیف در پنل هم عوض می‌شود
      return NextResponse.json({ ok: true })
    }

    const r = await sendTaskToTelegram(id)
    if (!r.ok) return NextResponse.json({ error: r.errorFa || 'ارسال تکلیف در تلگرام ناموفق بود' }, { status: 400 })
    void kickSync() // سینک فوری: tgSentAt و وضعیت تکلیف در پنل هم عوض می‌شود
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('POST /api/tasks/[id]/telegram error', e)
    return NextResponse.json({ error: 'ارسال تکلیف در تلگرام ناموفق بود' }, { status: 500 })
  }
}
