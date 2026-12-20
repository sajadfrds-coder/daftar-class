import { teacherOnly, teacherContext, canWrite, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { saveFile, deleteStoredFile, getOrCreateStudentDriveFolder } from '@/lib/storage'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل

const MAX = 10 * 1024 * 1024

interface Params {
  params: Promise<{ id: string }>
}

/** آپلود پاسخ صوتی استاد به تمرین تلفظ شاگرد — روی درایو */
export async function POST(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    const { id } = await params
    const task = await db.task.findUnique({
      where: { id },
      include: { submission: true, student: true },
    })
    if (!task) return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })
    // مرحلهٔ ۱۰ ممیزی (P1) — پاسخ صوتی روی تکلیفِ شاگردِ استادِ دیگر → 404
    await assertOwnedStudent(teacher, task.studentId)
    if (!task.submission) {
      return NextResponse.json({ error: 'شاگرد هنوز چیزی تحویل نداده است' }, { status: 400 })
    }

    const form = await request.formData()
    const file = form.get('file')
    if (!file || typeof file !== 'object' || !('arrayBuffer' in file))
      return NextResponse.json({ error: 'فایلی انتخاب نشده است' }, { status: 400 })
    const f = file as File
    if (f.size === 0) return NextResponse.json({ error: 'فایل خالی است' }, { status: 400 })
    if (f.size > MAX)
      return NextResponse.json({ error: 'حجم فایل باید کمتر از ۱۰ مگابایت باشد' }, { status: 400 })
    if (!f.type.startsWith('audio/'))
      return NextResponse.json({ error: 'فقط فایل صوتی' }, { status: 400 })

    // ——— فاز ۲ (دور ۵۷) — ذخیره-اول، حذف-بعد (رفع حذف-قبل-از-ذخیره) ———
    // ترتیب قبلی «حذف فایل قبلی ← ذخیرهٔ تازه» بود: اگر ذخیره یا ساخت پوشهٔ درایو
    // شکست می‌خورد، فایلِ قبلی از قبل پاک شده بود و رکورد DB به مسیرِ مرده
    // اشاره می‌کرد (لینک مرده + از دست رفتن بازخورد). حالا: اول فایل تازه
    // ذخیره می‌شود، بعد DB به‌روز می‌شود، بعد فایل قبلی پاک می‌شود؛ اگر ذخیره
    // شکست بخورد فایل قبلی دست‌نخورده می‌ماند و اگر DB شکست بخورد فایل تازه پاک می‌شود.
    const folder = await getOrCreateStudentDriveFolder(task.student)
    const key = await saveFile(Buffer.from(await f.arrayBuffer()), f.name || 'feedback.mp3', f.type, {
      compressAudio: true,
      driveFolderId: folder,
    })
    const oldPath = task.submission.feedbackAudioPath
    try {
      await db.submission.update({
        where: { taskId: id },
        data: { feedbackAudioPath: key, feedbackAudioName: f.name || 'پاسخ-صوتی' },
      })
    } catch (e) {
      // ثبت DB نشد — فایلِ تازه‌یتهمشده را پاک کن و خطا را پاس بده (فایل قبلی سالم ماند)
      await deleteStoredFile(key).catch(() => {})
      throw e
    }
    await db.taskEdit.create({
      data: { taskId: id, summary: 'پاسخ صوتی استاد ضمیمه شد' },
    })
    if (oldPath && oldPath !== key) await deleteStoredFile(oldPath).catch(() => {})

    // اطلاع به شاگرد (تلگرام اگر وصل است)
    try {
      const { sendTelegramMessage } = await import('@/lib/telegram')
      if (task.student.telegramChatId) {
        await sendTelegramMessage(
          task.student.telegramChatId,
          `🎙 استاد برای تمرین «${task.title}» پاسخ صوتی فرستاد — در صفحهٔ تکالیفت بشنو.`
        )
      }
    } catch { /* اختیاری */ }

    void kickSync() // سینک فوری: بازخورد صوتی در نمونهٔ دیگر هم دیده می‌شود
    return NextResponse.json({ ok: true, feedbackAudioPath: key })
  } catch (e) {
    return errorResponse(e)
  }
}

/** حذف پاسخ صوتی */
export async function DELETE(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    const { id } = await params
    const task = await db.task.findUnique({ where: { id }, include: { submission: true } })
    if (!task?.submission?.feedbackAudioPath) {
      return NextResponse.json({ error: 'پاسخ صوتیای نیست' }, { status: 404 })
    }
    // مرحلهٔ ۱۰ ممیزی (P1) — حذف پاسخ صوتیِ تکلیفِ استادِ دیگر → 404
    await assertOwnedStudent(teacher, task.studentId)
    await deleteStoredFile(task.submission.feedbackAudioPath)
    await db.submission.update({
      where: { taskId: id },
      data: { feedbackAudioPath: null, feedbackAudioName: null },
    })
    void kickSync() // سینک فوری: حذف بازخورد صوتی در نمونهٔ دیگر هم دیده می‌شود
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
