import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { saveFile, getOrCreateStudentDriveFolder, assertUploadContentSafe, deleteStoredFile } from '@/lib/storage'
import { HttpError } from '@/lib/rbac'
import { buildSubmissionNotifyEmail, getLinkOrigin, sendMail } from '@/lib/email'
import { getSmtp, getTeacherName } from '@/lib/settings'
import { runSubmissionSideEffects } from '@/lib/telegram'
import { notifyTeacherSubmission } from '@/lib/homework-notify'
import { sendPushToTeachers } from '@/lib/push'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON
import {
  collectSubmitFiles,
  webSubmitFileError,
  buildSubmissionFileName,
  collectDoomedSubmissionKeys,
  WEB_SUBMIT_MAX_TOTAL_BYTES,
} from '@/lib/web-submit-core'  // دور ۸۷/۸۸ — هستهٔ خالصِ تحویل چندفایلی + مرگ‌شناسیِ ارسالِ مجدد

/**
 * دور ۸۷ (۲/۴) — تحویلِ چندفایلیِ وب:
 *
 * مسیرِ وبِ تحویل تا این دور فقط یک فایل می‌گرفت؛ ربات تلگرام از دور ۳۵
 * چندفایلی است (SubmissionFile + نام‌گذاریِ <پایه>_<نوبت>). حالا هر دو کانال
 * از یک هستهٔ خالص (web-submit-core.ts) همان قواعد را می‌خورند:
 *
 *   • خواندنِ فرم — collectSubmitFiles: «files» (چندتاییِ تازه) + «file»
 *     (کلاینت‌های کش‌شدهٔ قدیمی) تا سقفِ ۱۰ فایل
 *   • مرزِ هر فایل — webSubmitFileError (۱۰ مگابایت + فهرستِ انواع) و
 *     اسنیفِ magic bytes (assertUploadContentSafe) مثلِ قبل
 *   • نام‌گذاری — buildSubmissionFileName(task.baseFileName, …) — همان
 *     قاعدهٔ ربات؛ ستون‌های تک‌فایلیِ قدیمیِ Submission (fileName/filePath)
 *     با فایلِ اولِ هم‌راستا می‌مانند (همان رفتارِ finalize ربات)
 *   • ردیف‌های SubmissionFile — ارسالِ مجدد جایگزین است: ردیف‌های قبلی
 *     حذف و ردیف‌های تازه با fileNumber ساخته می‌شوند؛ فایل‌های فیزیکیِ
 *     یتیمِ قبلی best-effort پاک می‌شوند. دور ۸۸ — قاعدهٔ مرگ‌شناسی حالا
 *     در هستهٔ خالصِ مشترکِ دو کانال است (collectDoomedSubmissionKeys):
 *     صدای قبلی فقط با صدای تازه محکوم می‌شود و ارجاع‌های SubmissionHistory
 *     محافظت می‌شوند (تاریخچه مالکِ فایل‌های قدیمی است)
 *   • دفتر کل (دور ۷۸) — هر فایلِ تحویل‌شده یک ردیف inbound می‌گیرد
 *     (kind=homework, source=web) تا تب درایوِ پنل دریافتی‌های وب را هم
 *     کنارِ تلگرام نشان دهد — هم‌قاموسِ finalize ربات؛ fail-soft
 *   • آینهٔ درایوی خودِ شاگرد (دور ۷۳/۷۹) — برای همهٔ فایل‌ها + صدا؛
 *     شکستِ گذرا به صفٔ مقاوم می‌رود؛ پاسخ شاگرد هرگز منتظرِ آینه نمی‌ماند
 *
 * صدای ضبط‌شدهٔ تمرینِ تلفظ (audio) و لینک درایو/یادداشت/تیک‌ها/خودارزیابی/
 * دقیقه‌های تمرین مثلِ قبل تک‌تکه کار می‌کنند — فقط «file» چندتایی شد.
 */

/** جلوگیری از معطل ماندن پاسخ شاگرد پشت ارسال ایمیل */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ])
}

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
    // دور ۸۷ — فایل‌های تحویل: آرایه (تا ۱۰) به‌جایِ تک‌فایل
    let submitFiles: File[] = []
    let audio: File | null = null
    // خودارزیابی هر آیتم: itemId → 1|2|3
    let confidences: Record<string, number> = {}
    // زمان تمرین اعلام‌شده (دقیقه)
    let practiceMinutes: number | null = null

    if (contentType.includes('multipart/form-data')) {
      // مرحلهٔ ۱: سقف حجم کل درخواست multipart پیش از بافر کامل — دور ۸۷:
      // ۱۰ فایل × ۱۰ مگابایت + صدای ضبط (۱۰ مگابایت) + فرم؛ پشتیبانِ
      // WEB_SUBMIT_MAX_TOTAL_BYTESِ هستهٔ خالص (سقفِ مجموعِ خودِ فایل‌ها)
      const cl = Number(request.headers.get('content-length') || '0')
      if (Number.isFinite(cl) && cl > WEB_SUBMIT_MAX_TOTAL_BYTES + 12 * 1024 * 1024) {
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
      // دور ۸۷ — «files» چندتایی + «file» قدیمی، هر دو از یک قلاب
      const collected = collectSubmitFiles(form)
      if (collected.error) {
        return NextResponse.json({ error: collected.error }, { status: 400, headers: NO_STORE })
      }
      submitFiles = collected.files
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

    // دور ۸۷ — ذخیرهٔ همهٔ فایل‌ها با نام‌گذاریِ مشترکِ ربات:
    // <baseFileName|عنوان>_<نوبت>.<پسوند> — مرزِ حجم/نوع از هستهٔ خالص +
    // اسنیفِ magic bytes مثلِ قبل. ستون‌های قدیمی با فایلِ اول پر می‌شوند.
    const savedFiles: {
      fileName: string
      filePath: string
      mimeType: string
      fileSize: number
      driveLink?: string
    }[] = []
    // دور ۷۳ — بافرهای آینهٔ درایوی خودِ شاگرد (best-effort؛ بعد از تراکنش آتش می‌شوند)
    const mirrorFiles: { buffer: Buffer; name: string; mime: string; key: string }[] = []
    for (let i = 0; i < submitFiles.length; i++) {
      const f = submitFiles[i]
      const fileErr = webSubmitFileError(f.size, f.type || '')
      if (fileErr) {
        return NextResponse.json({ error: fileErr }, { status: 400, headers: NO_STORE })
      }
      const fileBuf = Buffer.from(await f.arrayBuffer())
      // مرحلهٔ ۱: امضای واقعی فایل با نوع اعلامی هم‌خوان باشد (ضد فایل جعلی)
      try {
        assertUploadContentSafe(fileBuf, f.type || 'application/octet-stream')
      } catch (e) {
        return NextResponse.json(
          { error: e instanceof HttpError ? e.message : 'محتوای فایل با نوع اعلامی هم‌خوانی ندارد' },
          { status: 400, headers: NO_STORE }
        )
      }
      const finalName = buildSubmissionFileName(task.baseFileName, task.title, i + 1, f.name || '')
      const storedKey = await saveFile(fileBuf, finalName, f.type || 'application/octet-stream', {
        compressAudio: (f.type || '').startsWith('audio/'),
        driveFolderId: studentFolder,
      })
      savedFiles.push({
        fileName: finalName,
        filePath: storedKey,
        mimeType: f.type || 'application/octet-stream',
        fileSize: fileBuf.length,
        driveLink: storedKey.startsWith('drv-')
          ? `https://drive.google.com/file/d/${storedKey.slice(4)}/view`
          : undefined,
      })
      mirrorFiles.push({ buffer: fileBuf, name: finalName, mime: f.type || 'application/octet-stream', key: storedKey })
    }

    // ذخیرهٔ صدای ضبط‌شده (تمرین تلفظ) — روی درایو + فشرده‌سازی
    let audioPath: string | null = task.submission?.audioPath ?? null
    let audioName: string | null = task.submission?.audioName ?? null
    let mirrorAudio: { buffer: Buffer; name: string; mime: string; key: string } | null = null
    if (audio && audio.size > 0) {
      const audioErr = webSubmitFileError(audio.size, audio.type || 'audio/webm')
      if (audioErr) {
        return NextResponse.json({ error: audioErr }, { status: 400, headers: NO_STORE })
      }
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
      audioPath = await saveFile(audioBuf, audio.name || 'recording.webm', audio.type || 'audio/webm', {
        compressAudio: true,
        driveFolderId: studentFolder,
      })
      audioName = audio.name || 'ضبط-صدا'
      mirrorAudio = { buffer: audioBuf, name: audio.name || 'recording.webm', mime: audio.type || 'audio/webm', key: audioPath }
    }

    // ثبت یا به‌روزرسانی submission
    const hasContent = Boolean(driveLink || note || savedFiles.length > 0 || audio)
    // ——— تاریخچهٔ ارسال مجدد ———
    // اگر این «دومین یا چندمین» تحویل است، نسخهٔ قبلی پیش از بازنویسی
    // در SubmissionHistory بایگانی می‌شود تا هیچ ارسالی گم نشود.
    // فاز ۲ (۱۲): بایگانی، ثبت تحویل، وضعیت تکلیف و تاریخچه حالا در «یک تراکنش»
    // انجام می‌شود — یا همه یا هیچ؛ نیمه‌کاره دیگر ممکن نیست.
    let resubmitAttempt: number | null = null
    const prev = task.submission
    const hasPrevContent = Boolean(prev && (prev.note || prev.fileName || prev.driveLink || prev.audioName))
    if (hasPrevContent) resubmitAttempt = (prev?.attemptNo ?? 1) + 1

    // دور ۸۷/۸۸ — مرگ‌شناسیِ فایل‌های ارسالِ قبلی (پیش از تراکنش، فقط وقتی
    // فایلِ تازه آمده): ردیف‌های SubmissionFileِ قبلی + ستونِ تک‌فایلیِ قدیمی
    // جایگزین می‌شوند؛ فایل‌های فیزیکیِ یتیم best-effort پاک می‌شوند. دور ۸۸ —
    // قاعده حالا در هستهٔ خالصِ مشترک است (collectDoomedSubmissionKeys):
    // صدای قبلی فقط با صدای تازه محکوم می‌شود و هر کلیدی که SubmissionHistoryِ
    // همین تکلیف به آن ارجاع می‌دهد محافظت می‌شود (تاریخچه مالکِ فایل‌های
    // قدیمی است) — رفتار بیت‌به‌بیت همان دور ۸۷، حالا با ربات هم‌قاعده.
    let doomed: string[] = []
    if (prev && savedFiles.length > 0) {
      const oldFiles = await db.submissionFile
        .findMany({ where: { submissionId: prev.id }, select: { filePath: true } })
        .catch(() => [])
      const histRefs = await db.submissionHistory
        .findMany({ where: { taskId: task.id }, select: { filePath: true } })
        .catch(() => [])
      doomed = collectDoomedSubmissionKeys({
        oldFileKeys: oldFiles.map((f) => f.filePath),
        oldSingleFileKey: prev.filePath,
        oldAudioKey: prev.audioPath,
        hasNewAudio: Boolean(mirrorAudio),
        keepKeys: [...savedFiles.map((sf) => sf.filePath), ...histRefs.map((h) => h.filePath)],
      })
    }

    // ستون‌های تک‌فایلیِ قدیمی با فایلِ اولِ دسته هم‌راستا می‌مانند (رفتارِ finalize ربات)
    let fileName: string | null = task.submission?.fileName ?? null
    let filePath: string | null = task.submission?.filePath ?? null
    if (savedFiles.length > 0) {
      fileName = savedFiles[0].fileName
      filePath = savedFiles[0].filePath
    }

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
      let submissionId: string | null = prev?.id ?? null
      if (prev) {
        await tx.submission.update({ where: { taskId: task.id }, data: subData })
      } else if (hasContent) {
        try {
          const created = await tx.submission.create({ data: { taskId: task.id, ...subData } })
          submissionId = created.id
        } catch (e) {
          // فاز ۲ (۱۳) — گارد هم‌زمانی تحویل مجدد: اگر دو درخواستِ هم‌زمان هر دو
          // رکورد را بسازند، دومی با P2002 می‌شکند؛ به‌جای خطای ۵۰۰ همان رکوردِ
          // تازه‌ساخته به‌روزرسانی می‌شود (هیچ تحویلی گم نمی‌شود)
          if ((e as { code?: string })?.code !== 'P2002') throw e
          const existing = await tx.submission.findUnique({ where: { taskId: task.id }, select: { id: true } })
          if (existing) {
            await tx.submission.update({ where: { taskId: task.id }, data: subData })
            submissionId = existing.id
          }
        }
      }

      // دور ۸۷ — ردیف‌های چندفایلی: ارسالِ مجدد جایگزین است (همان finalize ربات)؛
      // بدونِ فایلِ تازه، ردیف‌های قبلی دست‌نخورده می‌مانند (تحویلِ فقط-متنی/فقط-صدا)
      if (submissionId && savedFiles.length > 0) {
        await tx.submissionFile.deleteMany({ where: { submissionId } })
        for (let i = 0; i < savedFiles.length; i++) {
          const sf = savedFiles[i]
          await tx.submissionFile.create({
            data: {
              submissionId,
              fileName: sf.fileName,
              filePath: sf.filePath,
              fileSize: sf.fileSize,
              mimeType: sf.mimeType,
              driveLink: sf.driveLink ?? null,
              fileNumber: i + 1,
            },
          })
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
              savedFiles.length > 1
                ? `تحویل چندفایلی از وب (${savedFiles.length} فایل)`
                : hasContent && resubmitAttempt !== null
                  ? `تحویل مجدد ثبت شد (نوبت ${resubmitAttempt})`
                  : hasContent
                    ? 'تحویل ثبت شد'
                    : 'تیک‌ها به‌روزرسانی شد',
          },
        })
        .catch(() => {})
    })

    // دور ۸۷ — پاک‌سازیِ فایل‌های فیزیکیِ یتیمِ ارسالِ قبلی (best-effort،
    // بعد از تراکنشِ موفق؛ هر شکستی بی‌صدا می‌ماند — درایو بعداً جمع می‌شود)
    for (const key of doomed) {
      await deleteStoredFile(key).catch(() => { /* best-effort */ })
    }

    // ——— دور ۷۳/۷۹ — آینهٔ درایوی خودِ شاگرد + دور ۷۸ — دفتر کل ———
    // کارت وبِ شاگرد مثلِ ربات رفتار می‌کند: پوشهٔ تاریخ + پوشهٔ همین تکلیف
    // در درایو خودِ شاگردِ متصل + ردیفِ دفتر کل برای هر فایل. آتش-و-فراموش:
    // شکست هرگز پاسخ تحویل را عقب نمی‌زند؛ شکستِ گذرا به صفٔ مقاوم می‌رود
    // (drain ۵دقیقه‌ای با backoff) و بایت‌ها از کلیدِ ذخیره بازیابی می‌شوند.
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
        let studentDriveFolderLink: string | undefined
        const mirrorLinks: (string | undefined)[] = []
        for (let i = 0; i < mirrorFiles.length; i++) {
          const mf = mirrorFiles[i]
          const r = await uploadToStudentDrive(student.id, mf.buffer, mf.name, mf.mime, task.title)
          if (r.ok) {
            studentDriveFolderLink = r.folderLink
            mirrorLinks[i] = r.link ?? undefined
            if (!firstLink && r.link) firstLink = r.link
          } else {
            queueIfMissed(r, mf.key, mf.name, mf.mime)
          }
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
          else queueIfMissed(r, mirrorAudio.key, mirrorAudio.name, mirrorAudio.mime)
        }
        if (firstLink) {
          await db.submission
            .update({ where: { taskId: task.id }, data: { studentDriveLink: firstLink } })
            .catch(() => {})
        }

        // دور ۸۷ — دفتر کل (پاریتهٔ کامل با finalize ربات): هر فایلِ تحویل‌شده
        // یک ردیف inbound (kind=homework, source=web)؛ ردیف‌های دریافتیِ همین
        // تکلیف از ارسالِ قبلی با سنگ‌مزار حذف می‌شوند — fail-soft.
        try {
          const { recordInboundExchange } = await import('@/lib/drive-exchange')
          const { entomb } = await import('@/lib/tombstones')
          const stale = await db.driveExchange.findMany({
            where: { taskId: task.id, direction: 'inbound' },
            select: { id: true },
          })
          if (stale.length > 0) {
            await entomb('exchanges', stale.map((r) => r.id))
            await db.driveExchange.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } })
          }
          for (let i = 0; i < savedFiles.length; i++) {
            const sf = savedFiles[i]
            await recordInboundExchange({
              studentId: student.id,
              taskId: task.id,
              fileName: sf.fileName,
              filePath: sf.filePath,
              mimeType: sf.mimeType,
              fileSize: sf.fileSize,
              teacherDriveLink: sf.driveLink ?? null,
              studentDriveLink: mirrorLinks[i] ?? null,
              studentFolderLink: studentDriveFolderLink ?? null,
              source: 'web',
            })
          }
          if (savedFiles.length > 0) void kickSync() // ردیف‌های دفتر کل همین لحظه به نمونهٔ ربات برسند
        } catch { /* دفتر کل هرگز جریان تحویل را نمی‌شکند */ }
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
            // دور ۸۷ — همهٔ فایل‌های دسته در یک خط (نمایشی؛ دانلود از پنل)
            fileName: savedFiles.length > 0 ? savedFiles.map((sf) => sf.fileName).join('، ') : null,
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

    // اعلان تلگرام به استاد — دور ۸۳: متنِ غنی (نوبت، تیک‌ها، فایل‌ها، پیام،
    // ساعتِ تهران) + ماتریسِ اعلان + fallback صفِ مقاومِ BotOutbox. دور ۸۷:
    // همهٔ فایل‌های دسته — هم‌قاموسِ finalize ربات. هرگز تحویل را خراب نمی‌کند.
    void notifyTeacherSubmission({
      studentName: student.name,
      taskTitle: task.title,
      source: 'web',
      attemptNo: resubmitAttempt ?? 1,
      doneCount: doneItemIds.length,
      totalCount: task.items.length,
      fileNames: savedFiles.map((sf) => sf.fileName),
      audioName,
      note,
      driveLink,
      submittedAt: new Date(),
    })

    // ★ اعلان مرورگر به استاد (Web Push) — تحویل جدید بدون باز کردن برنامه
    // دور ۱۲: قلمرو — فقط اشتراک‌های استادِ صاحبِ شاگرد
    sendPushToTeachers({
      title: savedFiles.length > 1 ? `📥 تحویل چندفایلی (${savedFiles.length} فایل)` : '📥 تحویل جدید',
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
    return NextResponse.json(
      { ok: true, notified, fileCount: savedFiles.length },
      { headers: NO_STORE }
    )
  } catch (e) {
    console.error('POST /api/student-view/submit error', e)
    return NextResponse.json({ error: 'ارسال تکلیف ناموفق بود' }, { status: 500, headers: NO_STORE })
  }
}
