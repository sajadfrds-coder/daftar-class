import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { saveFile, getOrCreateStudentDriveFolder, assertUploadContentSafe } from '@/lib/storage'
import { HttpError } from '@/lib/rbac'
import { buildSubmissionNotifyEmail, getLinkOrigin, sendMail } from '@/lib/email'
import { getSmtp, getTeacherName } from '@/lib/settings'
import { runSubmissionSideEffects } from '@/lib/telegram'
import { notifyTeacherSubmission } from '@/lib/homework-notify'
import { sendPushToTeachers } from '@/lib/push'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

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

/** پاسخ این مسیر شخصیِ شاگرد است (توکن در بدنه) — هرگز کش نشود */
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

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
    // خودارزیابی هر آیتم: itemId → 1|2|3
    let confidences: Record<string, number> = {}
    // زمان تمرین اعلام‌شده (دقیقه)
    let practiceMinutes: number | null = null

    if (contentType.includes('multipart/form-data')) {
      // مرحلهٔ ۱: سقف حجم کل درخواست multipart (فایل ۱۰MB + صدا ۱۰MB + فرم) — پیش از بافر کامل
      const cl = Number(request.headers.get('content-length') || '0')
      if (Number.isFinite(cl) && cl > 22 * 1024 * 1024) {
        return NextResponse.json({ error: 'حجم درخواست بیش از حد مجاز است' }, { status: 413, headers: NO_STORE })
      }
      const form = await request.formData()
      token = String(form.get('token') || '')
      taskId = String(form.get('taskId') || '')
      driveLink = form.get('driveLink') ? String(form.get('driveLink')).trim() : null
      note = form.get('note') ? String(form.get('note')).trim() : null
      doneItemIds = String(form.get('itemIds') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const pm = form.get('practiceMinutes')
      if (pm && Number(pm) > 0) practiceMinutes = Math.min(600, Math.round(Number(pm)))
      try {
        const c = form.get('confidences')
        if (c) confidences = JSON.parse(String(c)) as Record<string, number>
      } catch { /* اختیاری */ }
      const f = form.get('file')
      if (f && typeof f === 'object' && 'arrayBuffer' in f) file = f as File
      const a = form.get('audio')
      if (a && typeof a === 'object' && 'arrayBuffer' in a && (a as File).size > 0) audio = a as File
    } else {
      const body = await safeJson<Record<string, any>>(request)
      token = String(body.token || '')
      taskId = String(body.taskId || '')
      driveLink = body.driveLink ? String(body.driveLink).trim() : null
      note = body.note ? String(body.note).trim() : null
      doneItemIds = Array.isArray(body.itemIds) ? body.itemIds.map(String) : []
      if (body.practiceMinutes && Number(body.practiceMinutes) > 0) {
        practiceMinutes = Math.min(600, Math.round(Number(body.practiceMinutes)))
      }
      confidences = body.confidences && typeof body.confidences === 'object' ? body.confidences : {}
    }

    // دور ۴۴ — سقف طول فیلدهای متنی مستقل از کلاینت؛ هیچ مسیر دورزدنی باقی نمی‌ماند
    if (note && note.length > 2000) note = note.slice(0, 2000)
    if (driveLink && driveLink.length > 600) driveLink = driveLink.slice(0, 600)

    if (!token || !taskId) return NextResponse.json({ error: 'اطلاعات ناقص است' }, { status: 400, headers: NO_STORE })

    // فقط نام + استاد — بقیهٔ فیلدهای رکورد شاگرد لازم نیست
    // دور ۱۲: teacherId برای قلمرو اعلان مرورگر (push) لازم است
    const student = await db.student.findUnique({
      where: { token },
      select: { id: true, name: true, teacherId: true },
    })
    if (!student) return NextResponse.json({ error: 'لینک پیدا نشد' }, { status: 404, headers: NO_STORE })

    const task = await db.task.findUnique({
      where: { id: taskId },
      // فقط فیلدهای لازمِ پوشهٔ درایو برای این شاگرده، نه کل رکورد
      include: {
        student: { select: { id: true, name: true, driveFolderId: true } },
        items: true,
        submission: true,
      },
    })
    if (!task || task.studentId !== student.id)
      return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404, headers: NO_STORE })

    // ★ انقضای مهلت: بعد از زمانی که استاد تعیین کرده، تحویل و به‌روزرسانی قفل می‌شود.
    // چکِ سرور معیار است (نه ساعتِ گوشی شاگرد) تا قابل دورزدن نباشد.
    if (task.dueDate && task.dueDate.getTime() < Date.now()) {
      return NextResponse.json(
        {
          error:
            'مهلت این تکلیف گذشته است و دیگر قابل تحویل نیست. اگر وقت بیشتری لازم داری، از استادت بخواه مهلت را تمدید کند.',
        },
        { status: 403, headers: NO_STORE }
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
        { status: 403, headers: NO_STORE }
      )
    }

    // ★ تکلیف قفل‌شده (وابسته به تحویل تکلیف قبلی) قابل تحویل نیست
    if (task.dependsOnTaskId) {
      const dep = await db.task.findUnique({ where: { id: task.dependsOnTaskId } })
      if (dep && dep.status !== 'submitted' && dep.status !== 'checked') {
        return NextResponse.json(
          {
            error: `این تکلیف هنوز باز نشده — اول تکلیف «${dep.title}» را تحویل بده.`,
          },
          { status: 403, headers: NO_STORE }
        )
      }
    }

    // همگام‌سازی تیک آیتم‌ها + خودارزیابی (😊😐😟)
    await Promise.all(
      task.items.map((item) => {
        const shouldBeDone = doneItemIds.includes(item.id)
        const conf = confidences[item.id]
        const confidence = Number.isInteger(conf) ? Math.min(3, Math.max(1, conf)) : item.confidence
        if (item.done === shouldBeDone && item.confidence === confidence) return Promise.resolve(null)
        return db.taskItem.update({
          where: { id: item.id },
          data: { done: shouldBeDone, doneAt: shouldBeDone ? new Date() : null, confidence },
        })
      })
    )

    // اعتبارسنجی لینک درایو
    if (driveLink && !/^https?:\/\//i.test(driveLink)) {
      driveLink = driveLink ? `https://${driveLink}` : null
    }

    // پوشهٔ اختصاصی شاگرد روی درایو — فایل‌های تحویل در پوشهٔ خودش
    const studentFolder = await getOrCreateStudentDriveFolder(task.student)

    // دور ۷۳ — بافرهای آینهٔ درایوی خودِ شاگرد (best-effort؛ بعد از تراکنش آتش می‌شوند)
    let mirrorFile: { buffer: Buffer; name: string; mime: string } | null = null
    let mirrorAudio: { buffer: Buffer; name: string; mime: string } | null = null

    // ذخیره فایل — ★ روی گوگل درایو (اگر وصل باشد) وگرنه لوکال
    let fileName: string | null = task.submission?.fileName ?? null
    let filePath: string | null = task.submission?.filePath ?? null
    if (file && file.size > 0) {
      if (file.size > MAX_FILE_SIZE)
        return NextResponse.json({ error: 'حجم فایل باید کمتر از ۱۰ مگابایت باشد' }, { status: 400, headers: NO_STORE })
      const ext = ALLOWED_TYPES[file.type]
      if (!ext) return NextResponse.json({ error: 'این نوع فایل پشتیبانی نمی‌شود' }, { status: 400, headers: NO_STORE })
      const fileBuf = Buffer.from(await file.arrayBuffer())
      // مرحلهٔ ۱: امضای واقعی فایل با نوع اعلامی هم‌خوان باشد (ضد فایل جعلی)
      try {
        assertUploadContentSafe(fileBuf, file.type)
      } catch (e) {
        return NextResponse.json(
          { error: e instanceof HttpError ? e.message : 'محتوای فایل با نوع اعلامی هم‌خوانی ندارد' },
          { status: 400, headers: NO_STORE }
        )
      }
      filePath = await saveFile(
        fileBuf,
        file.name || `submission${ext}`,
        file.type,
        { compressAudio: true, driveFolderId: studentFolder }
      )
      fileName = file.name || filePath
      mirrorFile = { buffer: fileBuf, name: file.name || `submission${ext}`, mime: file.type }
    }

    // ذخیرهٔ صدای ضبط‌شده (تمرین تلفظ) — روی درایو + فشرده‌سازی
    let audioPath: string | null = task.submission?.audioPath ?? null
    let audioName: string | null = task.submission?.audioName ?? null
    if (audio && audio.size > 0) {
      if (audio.size > MAX_FILE_SIZE)
        return NextResponse.json({ error: 'حجم فایل صوتی باید کمتر از ۱۰ مگابایت باشد' }, { status: 400, headers: NO_STORE })
      const ext = ALLOWED_TYPES[audio.type] || '.webm'
      const audioBuf = Buffer.from(await audio.arrayBuffer())
      // مرحلهٔ ۱: امضای واقعی فایل صوتی (فشرده‌سازی mp3 بعد از این سد انجام می‌شود)
      try {
        assertUploadContentSafe(audioBuf, audio.type || 'audio/webm')
      } catch (e) {
        return NextResponse.json(
          { error: e instanceof HttpError ? e.message : 'محتوای فایل صوتی معتبر نیست' },
          { status: 400, headers: NO_STORE }
        )
      }
      audioPath = await saveFile(
        audioBuf,
        audio.name || 'recording.webm',
        audio.type || 'audio/webm',
        { compressAudio: true, driveFolderId: studentFolder }
      )
      audioName = audio.name || 'ضبط-صدا'
      mirrorAudio = { buffer: audioBuf, name: audio.name || 'recording.webm', mime: audio.type || 'audio/webm' }
    }

    // ثبت یا به‌روزرسانی submission
    const hasContent = Boolean(driveLink || note || file || audio)
    // ——— تاریخچهٔ ارسال مجدد ———
    // اگر این «دومین یا چندمین» تحویل است، نسخهٔ قبلی پیش از بازنویسی
    // در SubmissionHistory بایگانی می‌شود تا هیچ ارسالی گم نشود.
    // فاز ۲ (۱۲): بایگانی، ثبت تحویل، وضعیت تکلیف و تاریخچه حالا در «یک تراکنش»
    // انجام می‌شود — یا همه یا هیچ؛ نیمه‌کاره دیگر ممکن نیست.
    let resubmitAttempt: number | null = null
    const prev = task.submission
    const hasPrevContent = Boolean(prev && (prev.note || prev.fileName || prev.driveLink || prev.audioName))
    if (hasPrevContent) resubmitAttempt = (prev?.attemptNo ?? 1) + 1

    const subData = {
      driveLink: driveLink ?? prev?.driveLink ?? null,
      note: note ?? prev?.note ?? null,
      fileName,
      filePath,
      audioPath,
      audioName,
      practiceSeconds:
        practiceMinutes !== null
          ? practiceMinutes * 60
          : prev?.practiceSeconds ?? null,
      submittedAt: new Date(),
      ...(resubmitAttempt !== null ? { attemptNo: resubmitAttempt } : {}),
    }

    await db.$transaction(async (tx) => {
      // بایگانی نسخهٔ قبلی تحویل
      if (prev && hasContent && hasPrevContent) {
        await tx.submissionHistory
          .create({
            data: {
              taskId: task.id,
              attemptNo: prev.attemptNo,
              note: prev.note,
              fileName: prev.fileName,
              filePath: prev.filePath,
              driveLink: prev.driveLink,
              audioName: prev.audioName,
            },
          })
          .catch(() => {})
      }

      // ثبت یا به‌روزرسانی submission
      if (prev) {
        await tx.submission.update({ where: { taskId: task.id }, data: subData })
      } else if (hasContent) {
        try {
          await tx.submission.create({ data: { taskId: task.id, ...subData } })
        } catch (e) {
          // فاز ۲ (۱۳) — گارد هم‌زمانی تحویل مجدد: اگر دو درخواستِ هم‌زمان هر دو
          // رکورد را بسازند، دومی با P2002 می‌شکند؛ به‌جای خطای ۵۰۰ همان رکوردِ
          // تازه‌ساخته به‌روزرسانی می‌شود (هیچ تحویلی گم نمی‌شود)
          if ((e as { code?: string })?.code !== 'P2002') throw e
          await tx.submission.update({ where: { taskId: task.id }, data: subData })
        }
      }

      // وضعیت تکلیف: اگر چیزی تحویل داده شده و بررسی نشده باشد
      const newStatus = hasContent && task.status !== 'checked' ? 'submitted' : task.status
      if (newStatus !== task.status) {
        await tx.task.update({ where: { id: task.id }, data: { status: newStatus } })
      }

      // تاریخچه
      await tx.taskEdit
        .create({
          data: {
            taskId: task.id,
            summary:
              hasContent && resubmitAttempt !== null
                ? `تحویل مجدد ثبت شد (نوبت ${resubmitAttempt})`
                : hasContent
                  ? 'تحویل ثبت شد'
                  : 'تیک‌ها به‌روزرسانی شد',
          },
        })
        .catch(() => {})
    })

    // ——— دور ۷۳ — آینهٔ فایل/صدای تحویل در گوگل درایوی خودِ شاگرد ———
    // کارت وبِ شاگرد حالا مثل ربات رفتار می‌کند: پوشهٔ تاریخ + پوشهٔ همین تکلیف
    // در درایو خودِ شاگردِ متصل. آتش-و-فراموش: شکست هرگز پاسخ تحویل را عقب نمی‌زند.
    // دور ۷۹ — شکستِ گذرا به صفٔ مقاوم درایو می‌رود (drain ۵دقیقه‌ای با backoff)؛
    // بایت‌ها از کلیدِ ذخیرهٔ اصلی (filePath/audioPath) بازیابی می‌شوند.
    void (async () => {
      try {
        const { getStudentDrive, uploadToStudentDrive } = await import('@/lib/student-drive')
        const { enqueueDriveOutbox, isPermanentMirrorReason } = await import('@/lib/drive-outbox')
        const queueIfMissed = (
          r: Awaited<ReturnType<typeof uploadToStudentDrive>>,
          key: string | null,
          name: string,
          mime: string
        ) => {
          if (!r.ok && key && !isPermanentMirrorReason(r.reason)) {
            void enqueueDriveOutbox({
              target: 'studentMirror',
              studentId: student.id,
              taskId: task.id,
              filePath: key,
              fileName: name,
              mimeType: mime,
              taskTitle: task.title,
            }).catch(() => {})
          }
        }
        if (!(await getStudentDrive(student.id))) return
        let firstLink: string | undefined
        if (mirrorFile) {
          const r = await uploadToStudentDrive(
            student.id,
            mirrorFile.buffer,
            mirrorFile.name,
            mirrorFile.mime,
            task.title
          )
          if (r.ok && r.link) firstLink = r.link
          else queueIfMissed(r, filePath, mirrorFile.name, mirrorFile.mime)
        }
        if (mirrorAudio) {
          const r = await uploadToStudentDrive(
            student.id,
            mirrorAudio.buffer,
            mirrorAudio.name,
            mirrorAudio.mime,
            task.title
          )
          if (r.ok && r.link && !firstLink) firstLink = r.link
          else queueIfMissed(r, audioPath, mirrorAudio.name, mirrorAudio.mime)
        }
        if (firstLink) {
          await db.submission
            .update({ where: { taskId: task.id }, data: { studentDriveLink: firstLink } })
            .catch(() => {})
        }
      } catch { /* best-effort — آینهٔ درایو هرگز تحویل را خراب نمی‌کند */ }
    })()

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

    // اعلان تلگرام به استاد — دور ۸۳: متنِ غنی (نوبت، تیک‌ها، فایل، پیام، ساعتِ تهران)
    // + ماتریسِ اعلان + fallback صفِ مقاومِ BotOutbox. هرگز نباید تحویل را خراب کند.
    void notifyTeacherSubmission({
      studentName: student.name,
      taskTitle: task.title,
      source: 'web',
      attemptNo: resubmitAttempt ?? 1,
      doneCount: doneItemIds.length,
      totalCount: task.items.length,
      fileNames: fileName ? [fileName] : [],
      audioName,
      note,
      driveLink,
      submittedAt: new Date(),
    })

    // ★ اعلان مرورگر به استاد (Web Push) — تحویل جدید بدون باز کردن برنامه
    // دور ۱۲: قلمرو — فقط اشتراک‌های استادِ صاحبِ شاگرد
    sendPushToTeachers({
      title: '📥 تحویل جدید',
      body: `${student.name} — «${task.title}»`,
      url: '/',
    }, student.teacherId).catch(() => {})

    // ★ ربات نسخهٔ ۴: XP (۴۳)، نشان (۴۵)، اعلان والد (۶۵)، تکلیف وابسته (۲۱)، تمرین جفتی (۲۲)
    try {
      await runSubmissionSideEffects(task.id)
    } catch (e) {
      console.error('submission side effects failed', e)
    }

    void kickSync()
    return NextResponse.json({ ok: true, notified }, { headers: NO_STORE })
  } catch (e) {
    console.error('POST /api/student-view/submit error', e)
    return NextResponse.json({ error: 'ارسال تکلیف ناموفق بود' }, { status: 500, headers: NO_STORE })
  }
}
