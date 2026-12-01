import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { buildEmailContent, getOrigin, sendMail } from '@/lib/email'
import { getSmtp, getTeacherName } from '@/lib/settings'
import { isInternalUrl } from '@/lib/url'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const taskId = String(body.taskId || '')
    if (!taskId) return NextResponse.json({ error: 'تکلیف مشخص نیست' }, { status: 400 })

    const task = await db.task.findUnique({
      where: { id: taskId },
      include: { student: true, items: { orderBy: { order: 'asc' } } },
    })
    if (!task) return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })

    if (!task.student.email)
      return NextResponse.json(
        { sent: false, reason: 'no-email', error: 'برای این شاگرد ایمیل ثبت نشده است' },
        { status: 200 }
      )

    const teacherName = await getTeacherName()
    const origin = getOrigin(request)

    // دفاع دوم (سمت سرور): اگر مبدأ درخواست آدرس داخلی باشد،
    // لینک داخل ایمیل روی گوشی شاگرد هرگز باز نمی‌شود — قبل از هر چیز جلوی ارسال را می‌گیریم
    if (isInternalUrl(origin)) {
      return NextResponse.json(
        {
          sent: false,
          reason: 'internal-origin',
          error:
            'این آدرس (آدرس داخلی سرور) روی اینترنت عمومی باز نمی‌شود؛ لینک برای شاگرد مرده خواهد بود. برنامه را از آدرس عمومی (پیش‌نمایش) باز کن و دوباره ارسال بزن.',
        },
        { status: 200 }
      )
    }

    const smtp = await getSmtp()
    if (!smtp || !smtp.user || !smtp.pass) {
      // جیمیل تنظیم نشده — کلاینت باید از حالت یک‌کلیکی (mailto) استفاده کند
      return NextResponse.json({ sent: false, reason: 'no-smtp' }, { status: 200 })
    }

    const content = buildEmailContent(
      {
        studentName: task.student.name,
        taskTitle: task.title,
        dueDate: task.dueDate?.toISOString() ?? null,
        items: task.items.map((i) => ({ id: i.id, text: i.text })),
      },
      teacherName,
      origin,
      task.student.token
    )

    await sendMail(smtp, task.student.email, content)

    await db.task.update({
      where: { id: task.id },
      data: { sentAt: new Date(), sentVia: 'smtp' },
    })

    return NextResponse.json({ sent: true })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'ارسال ایمیل ناموفق بود'
    console.error('POST /api/send-email error', e)
    return NextResponse.json({ sent: false, error: message }, { status: 500 })
  }
}
