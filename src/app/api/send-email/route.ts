import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { buildEmailContent, buildReminderEmail, getLinkOrigin, sendMail } from '@/lib/email'
import { getSmtp, getTeacherName } from '@/lib/settings'
import { currentTeacher } from '@/lib/teachers'
import { isInternalUrl } from '@/lib/url'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

export async function POST(request: Request) {
  try {
    // دور ۱۲ — دروازهٔ ورود + قلمرو استاد: ارسال ایمیل از SMTP استاد
    // برای شاگردِ استادِ دیگر، کارِ بین‌استادی نیست
    const teacher = await currentTeacher(request)
    if (!teacher) {
      return NextResponse.json(
        { error: 'برای این کار باید وارد شوی', loginRequired: true },
        { status: 401 }
      )
    }

    const body = await safeJson<Record<string, any>>(request)
    const taskId = String(body.taskId || '')
    // kind: 'task' (پیش‌فرض — ارسال چک‌لیست) | 'reminder' (یادآوری برای تکلیف تحویل‌نشده)
    const kind = body.kind === 'reminder' ? 'reminder' : 'task'
    if (!taskId) return NextResponse.json({ error: 'تکلیف مشخص نیست' }, { status: 400 })

    const task = await db.task.findUnique({
      where: { id: taskId },
      include: { student: true, items: { orderBy: { order: 'asc' } } },
    })
    if (!task) return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })

    // دور ۱۲ — قلمرو چند-استادی: تکلیف/شاگرد فقط با استاد خودش
    if (task.student.teacherId && task.student.teacherId !== teacher.id) {
      return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })
    }

    if (!task.student.email)
      return NextResponse.json(
        { sent: false, reason: 'no-email', error: 'برای این شاگرد ایمیل ثبت نشده است' },
        { status: 200 }
      )

    const teacherName = await getTeacherName()
    // لینک ایمیل از «آدرس عمومی» ساخته می‌شود، نه آدرس درخواست —
    // چون وقتی برنامه از پنل پلتفرم باز شود، آدرس درخواست داخلی است
    // و لینک روی گوشی شاگرد باز نمی‌شود
    const origin = await getLinkOrigin(request)

    // دفاع دوم (سمت سرور): اگر هنوز آدرس عمومی معتبری نباشد و مبدأ درخواست داخلی باشد،
    // لینک داخل ایمیل روی گوشی شاگرد هرگز باز نمی‌شود — جلوی ارسال را می‌گیریم
    if (isInternalUrl(origin)) {
      return NextResponse.json(
        {
          sent: false,
          reason: 'internal-origin',
          error:
            'آدرس عمومی برنامه تنظیم نشده و برنامه از آدرس داخلی سرور باز شده است؛ لینک برای شاگرد مرده خواهد بود. از «تنظیمات ← آدرس عمومی برنامه» یک آدرس عمومی بگذار یا برنامه را از آدرس عمومی باز کن.',
        },
        { status: 200 }
      )
    }

    const smtp = await getSmtp()
    if (!smtp || !smtp.user || !smtp.pass) {
      // جیمیل تنظیم نشده — کلاینت باید از حالت یک‌کلیکی (mailto) استفاده کند
      return NextResponse.json({ sent: false, reason: 'no-smtp' }, { status: 200 })
    }

    const emailTask = {
      studentName: task.student.name,
      taskTitle: task.title,
      dueDate: task.dueDate?.toISOString() ?? null,
      items: task.items.map((i) => ({ id: i.id, text: i.text })),
    }

    const content =
      kind === 'reminder'
        ? buildReminderEmail(emailTask, teacherName, origin, task.student.token)
        : buildEmailContent(emailTask, teacherName, origin, task.student.token)

    await sendMail(smtp, task.student.email, content)

    // یادآوری هم «آخرین ارسال» را به‌روز می‌کند تا استاد بداند آخرین بار کی خبر داده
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
