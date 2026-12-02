import { NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { writeFile, mkdir } from 'fs/promises'
import path from 'path'
import { db } from '@/lib/db'
import { buildSubmissionNotifyEmail, getLinkOrigin, sendMail } from '@/lib/email'
import { getSmtp, getTeacherName } from '@/lib/settings'
import { getTelegram, sendTelegramMessage, buildSubmissionTelegramText } from '@/lib/telegram'

const UPLOAD_DIR = path.join(process.cwd(), 'db', 'uploads')

/** جلوگیری از معطل ماندن پاسخ شاگرد پشت ارسال ایمیل */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ])
}

const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'video/mp4': '.mp4',
  'text/plain': '.txt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/zip': '.zip',
}

const MAX_FILE_SIZE = 10 * 1024 * 1024 // ۱۰ مگابایت

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get('content-type') || ''
    let token = ''
    let taskId = ''
    let driveLink: string | null = null
    let note: string | null = null
    let doneItemIds: string[] = []
    let file: File | null = null
    let audio: File | null = null

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData()
      token = String(form.get('token') || '')
      taskId = String(form.get('taskId') || '')
      driveLink = form.get('driveLink') ? String(form.get('driveLink')).trim() : null
      note = form.get('note') ? String(form.get('note')).trim() : null
      doneItemIds = String(form.get('itemIds') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const f = form.get('file')
      if (f && typeof f === 'object' && 'arrayBuffer' in f) file = f as File
      const a = form.get('audio')
      if (a && typeof a === 'object' && 'arrayBuffer' in a && (a as File).size > 0) audio = a as File
    } else {
      const body = await request.json()
      token = String(body.token || '')
      taskId = String(body.taskId || '')
      driveLink = body.driveLink ? String(body.driveLink).trim() : null
      note = body.note ? String(body.note).trim() : null
      doneItemIds = Array.isArray(body.itemIds) ? body.itemIds.map(String) : []
    }

    if (!token || !taskId) return NextResponse.json({ error: 'اطلاعات ناقص است' }, { status: 400 })

    const student = await db.student.findUnique({ where: { token } })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404 })

    const task = await db.task.findUnique({
      where: { id: taskId },
      include: { student: true, items: true, submission: true },
    })
    if (!task || task.studentId !== student.id)
      return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })

    // ★ انقضای مهلت: بعد از زمانی که استاد تعیین کرده، تحویل و به‌روزرسانی قفل می‌شود.
    // چکِ سرور معیار است (نه ساعتِ گوشی شاگرد) تا قابل دورزدن نباشد.
    if (task.dueDate && task.dueDate.getTime() < Date.now()) {
      return NextResponse.json(
        {
          error:
            'مهلت این تکلیف گذشته است و دیگر قابل تحویل نیست. اگر وقت بیشتری لازم داری، از استادت بخواه مهلت را تمدید کند.',
        },
        { status: 403 }
      )
    }

    // ★ تکلیف بررسی‌شده (نمره‌گذاری‌شده) دیگر قابل تغییر نیست —
    // کارت شاگرد هم قفل است؛ این چکِ سرور همان قانون را تضمین می‌کند.
    if (task.status === 'checked') {
      return NextResponse.json(
        {
          error:
            'این تکلیف توسط استاد بررسی و نمره‌گذاری شده است. اگر چیزی باید اصلاح شود، با استادت هماهنگ کن.',
        },
        { status: 403 }
      )
    }

    // همگام‌سازی تیک آیتم‌ها
    await Promise.all(
      task.items.map((item) => {
        const shouldBeDone = doneItemIds.includes(item.id)
        if (item.done === shouldBeDone) return Promise.resolve(null)
        return db.taskItem.update({
          where: { id: item.id },
          data: { done: shouldBeDone, doneAt: shouldBeDone ? new Date() : null },
        })
      })
    )

    // اعتبارسنجی لینک درایو
    if (driveLink && !/^https?:\/\//i.test(driveLink)) {
      driveLink = driveLink ? `https://${driveLink}` : null
    }

    // ذخیره فایل
    let fileName: string | null = task.submission?.fileName ?? null
    let filePath: string | null = task.submission?.filePath ?? null
    if (file && file.size > 0) {
      if (file.size > MAX_FILE_SIZE)
        return NextResponse.json({ error: 'حجم فایل باید کمتر از ۱۰ مگابایت باشد' }, { status: 400 })
      const ext = ALLOWED_TYPES[file.type]
      if (!ext) return NextResponse.json({ error: 'این نوع فایل پشتیبانی نمی‌شود' }, { status: 400 })
      await mkdir(UPLOAD_DIR, { recursive: true })
      const storedName = `${randomBytes(12).toString('hex')}${ext}`
      const buffer = Buffer.from(await file.arrayBuffer())
      await writeFile(path.join(UPLOAD_DIR, storedName), buffer)
      fileName = file.name || storedName
      filePath = storedName
    }

    // ذخیرهٔ صدای ضبط‌شده (تمرین تلفظ)
    let audioPath: string | null = task.submission?.audioPath ?? null
    let audioName: string | null = task.submission?.audioName ?? null
    if (audio && audio.size > 0) {
      if (audio.size > MAX_FILE_SIZE)
        return NextResponse.json({ error: 'حجم فایل صوتی باید کمتر از ۱۰ مگابایت باشد' }, { status: 400 })
      const ext = ALLOWED_TYPES[audio.type] || '.webm'
      await mkdir(UPLOAD_DIR, { recursive: true })
      const storedName = `${randomBytes(12).toString('hex')}${ext}`
      await writeFile(path.join(UPLOAD_DIR, storedName), Buffer.from(await audio.arrayBuffer()))
      audioPath = storedName
      audioName = audio.name || 'ضبط-صدا'
    }

    // ثبت یا به‌روزرسانی submission
    const hasContent = Boolean(driveLink || note || file || audio)
    const subData = {
      driveLink: driveLink ?? task.submission?.driveLink ?? null,
      note: note ?? task.submission?.note ?? null,
      fileName,
      filePath,
      audioPath,
      audioName,
      submittedAt: new Date(),
    }

    if (task.submission) {
      await db.submission.update({ where: { taskId: task.id }, data: subData })
    } else if (hasContent) {
      await db.submission.create({ data: { taskId: task.id, ...subData } })
    }

    // وضعیت تکلیف: اگر چیزی تحویل داده شده و بررسی نشده باشد
    const newStatus = hasContent && task.status !== 'checked' ? 'submitted' : task.status
    if (newStatus !== task.status) {
      await db.task.update({ where: { id: task.id }, data: { status: newStatus } })
    }

    // اطلاع‌رسانی به استاد (اگر جیمیل در تنظیمات وصل شده باشد):
    // چه مواردی تیک خورده، لینک درایو، پیام شاگرد و زمان تحویل.
    // خطای ایمیل هرگز نباید تحویل شاگرد را خراب کند — فقط ثبتش می‌کنیم.
    let notified = false
    try {
      const smtp = await getSmtp()
      if (smtp && smtp.user && smtp.pass) {
        const teacherName = await getTeacherName()
        const content = buildSubmissionNotifyEmail(
          {
            studentName: student.name,
            taskTitle: task.title,
            dueDate: task.dueDate?.toISOString() ?? null,
            submittedAt: new Date(),
            items: task.items.map((item) => ({
              text: item.text,
              done: doneItemIds.includes(item.id),
            })),
            driveLink,
            note,
            fileName,
          },
          teacherName,
          // لینک «مشاهده در دفتر کلاس» هم باید عمومی باشد؛ آدرس درخواست شاگرد
          // (که از لینک عمومی می‌آید) یا آدرس عمومی تنظیم‌شده — نه آدرس داخلی
          await getLinkOrigin(request)
        )
        await withTimeout(sendMail(smtp, smtp.from || smtp.user, content), 8000)
        notified = true
      }
    } catch (mailErr) {
      console.error('submission notify email failed', mailErr)
    }

    // اعلان تلگرام به استاد (اگر تنظیم شده باشد) — هرگز نباید تحویل را خراب کند
    try {
      const tg = await getTelegram()
      if (tg?.botToken && tg.teacherChatId && tg.notifySubmissions) {
        await sendTelegramMessage(tg.teacherChatId, buildSubmissionTelegramText(student.name, task.title))
      }
    } catch (tgErr) {
      console.error('submission notify telegram failed', tgErr)
    }

    return NextResponse.json({ ok: true, notified })
  } catch (e) {
    console.error('POST /api/student-view/submit error', e)
    return NextResponse.json({ error: 'ارسال تکلیف ناموفق بود' }, { status: 500 })
  }
}
