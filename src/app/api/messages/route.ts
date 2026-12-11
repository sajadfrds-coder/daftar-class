import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { broadcastToChannel, sendMessageToStudent } from '@/lib/messaging'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل

/**
 * پیام آزاد استاد:
 *  { studentId, subject, body }  → پیام به یک شاگرد (ایمیل + تلگرام)
 *  { channel: true, subject, body } → اعلان عمومی در چنل تلگرام
 */
export async function POST(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const body = await request.json()
    const subject = String(body.subject || '').trim()
    const text = String(body.body || '').trim()

    if (!subject || !text) {
      return NextResponse.json({ error: 'موضوع و متن پیام را بنویس' }, { status: 400 })
    }

    if (body.channel) {
      const ok = await broadcastToChannel(`${subject}\n\n${text}`)
      if (!ok) {
        return NextResponse.json(
          { error: 'چنل تلگرام تنظیم نشده — اول در تنظیمات شناسهٔ چنل را بگذار' },
          { status: 400 }
        )
      }
      void kickSync() // سینک فوری: وضعیت مخاطب آخر هم ممکن است عوض شود
      return NextResponse.json({ ok: true, channel: true })
    }

    const studentId = String(body.studentId || '')
    if (!studentId) return NextResponse.json({ error: 'شاگرد را انتخاب کن' }, { status: 400 })

    const result = await sendMessageToStudent(studentId, subject, text)
    if (!result.email && !result.telegram) {
      return NextResponse.json(
        { error: 'برای این شاگرد نه ایمیل هست نه تلگرام وصل — راه ارتباطی ندارد' },
        { status: 400 }
      )
    }
    void kickSync() // سینک فوری: وضعیت مخاطب آخر/یادداشت‌ها به نمونهٔ دیگر می‌رود
    return NextResponse.json({ ok: true, ...result })
  } catch (e) {
    console.error('POST /api/messages error', e)
    return NextResponse.json({ error: 'ارسال پیام ناموفق بود' }, { status: 500 })
  }
}
