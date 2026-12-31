import { db } from '@/lib/db'
import { readStoredFile } from '@/lib/storage'
import { buildZip, type ZipEntryInput } from '@/lib/zip'
import { ARCHIVE_MAX_TOTAL_BYTES, formatBytes } from '@/lib/drive-bulk-core'
import { formatJalaliLong, faDigits } from '@/lib/jalali'
import { tehranParts } from '@/lib/tz'
import {
  agingLabel,
  allowedStudentIdsFor,
  manifestCsv,
  queueAgeMin,
  queueZipEntryPath,
  queueZipName,
  QUEUE_MANIFEST_NAME,
  type QueueManifestRow,
} from '@/lib/grading-queue'

/**
 * ————————————————————————————————————————————————
 *  دور ۹۱ — بستهٔ تصحیح صف — queue-archive.ts
 * ————————————————————————————————————————————————
 *
 *  حلقهٔ گمشدهٔ «ارسال و دریافت تکالیف»: صفٔ بازبینی (دور ۸۱/۸۳) تحویل‌های
 *  منتظر را نشان می‌داد ولی برای دیدنِ فایل‌ها باید تک‌تک لینک‌های درایو باز
 *  می‌شدند. حالا همان‌جا، یک‌جا: تحویل‌های تیک‌خوردهٔ صف → یک ZIP پوشه‌ای
 *  («شاگرد/تکلیف/فایل») + فهرستِ CSV با ارقام فارسی و BOM (اکسل).
 *
 *  • فقط خواندن — هیچ وضعیت تکلیفی عوض نمی‌شود؛ تصمیمِ بررسی/برگشت
 *    همچنان با کنش‌های گروهی همان صف می‌ماند (دانلود ≠ داوری)
 *  • مالکیت — استادِ غیرمالک فقط شاگردهای خودش (همان مرزِ صف و کنش‌ها)
 *  • fail-soft — فایلِ بازیابی‌نشده skip می‌شود و بسته با بقیه ساخته می‌شود
 *    (الگوی بستهٔ دفتر کل دور ۸۲)
 *  • سقفِ حجم — پیش‌چکِ حجم‌های اعلامی + گاردِ جمعِ واقعی حین خواندن
 *    (ARCHIVE_MAX_TOTAL_BYTES از drive-bulk-core)
 *  • تحویلِ تک‌فایلیِ قدیمی (Submission.filePath بدون SubmissionFile) هم
 *    گرفته می‌شود — چندفایلی (دور ۳۵/۸۷) مسیرِ اصلی است
 */

export interface QueueArchiveSkipRow {
  taskId: string
  /** برچسبِ خوانا برای توست/لاگ: «سارا — Lección 03» */
  label: string
  reason: string
}

export interface QueueArchiveResult {
  ok: boolean
  /** کد وضعیت پیشنهادی برای مسیر (400/404/500) */
  status?: number
  error?: string
  zip?: Buffer
  zipName?: string
  /** تکالیفی که دست‌کم یک فایلشان در بسته نشست */
  packedTaskIds: string[]
  /** ردیف‌های ردشده — مالکیت/وضعیت/فایلِ بازیابی‌نشده/سقفِ حجم */
  skipped: QueueArchiveSkipRow[]
}

/** یک منبعِ فایل برای ZIP — ردیف SubmissionFile یا تک‌فایلیِ قدیمی */
interface FileSource {
  fileName: string
  filePath: string
  fileSize: number
}

export async function buildQueueArchive(
  teacher: { id: string; role: string },
  taskIds: readonly string[]
): Promise<QueueArchiveResult> {
  const empty = { packedTaskIds: [] as string[], skipped: [] as QueueArchiveSkipRow[] }
  try {
    // مالکیت — همان مرزِ صف و کنش‌های گروهی (owner همه؛ بی‌استاد مشترک)
    const allowed = await allowedStudentIdsFor(teacher.role === 'owner' ? null : teacher.id)

    const tasks = await db.task.findMany({
      where: { id: { in: [...taskIds] } },
      select: {
        id: true,
        title: true,
        status: true,
        studentId: true,
        student: { select: { name: true } },
        submission: {
          select: {
            submittedAt: true,
            attemptNo: true,
            note: true,
            filePath: true,
            fileName: true,
            files: {
              orderBy: { fileNumber: 'asc' },
              select: { fileName: true, filePath: true, fileSize: true },
            },
          },
        },
      },
    })
    const byId = new Map(tasks.map((t) => [t.id, t]))
    const skipped: QueueArchiveSkipRow[] = []
    // نامزد = تحویلِ زندهٔ منتظرِ بررسیِ مجاز — submission تضمین‌شده
    const candidates: {
      task: (typeof tasks)[number]
      sub: NonNullable<(typeof tasks)[number]['submission']>
    }[] = []

    for (const id of taskIds) {
      const t = byId.get(id)
      if (!t) {
        skipped.push({ taskId: id, label: id, reason: 'پیدا نشد' })
        continue
      }
      const label = `${t.student.name} — «${t.title}»`
      const sub = t.submission
      if (allowed && !allowed.has(t.studentId)) {
        skipped.push({ taskId: id, label, reason: 'شاگردِ تو نیست' })
        continue
      }
      if (t.status !== 'submitted' || !sub?.submittedAt) {
        skipped.push({ taskId: id, label, reason: 'تحویلی در انتظار بررسی نیست' })
        continue
      }
      candidates.push({ task: t, sub })
    }

    // سقفِ حجم — پیش‌چکِ حجم‌های اعلامی (تک‌فایلیِ قدیمی: ۰ = نامعلوم؛
    // گاردِ جمعِ واقعی حین خواندنِ بایت‌ها همین مرز را پشتیبانی می‌کند)
    const declaredBytes = candidates.reduce(
      (s, c) => s + c.sub.files.reduce((a, f) => a + (f.fileSize || 0), 0),
      0
    )
    if (declaredBytes > ARCHIVE_MAX_TOTAL_BYTES) {
      return {
        ...empty,
        skipped,
        ok: false,
        status: 400,
        error: 'حجمِ انتخاب از سقفِ بسته بزرگ‌تر است — بسته را به چند بخش کوچک‌تر بشکن',
      }
    }

    // ترتیبِ خوانا داخل ZIP: شاگرد، بعد زمانِ تحویل (همان بستهٔ دفتر کل)
    const sorted = [...candidates].sort(
      (a, b) =>
        a.task.student.name.localeCompare(b.task.student.name, 'fa') ||
        a.sub.submittedAt.getTime() - b.sub.submittedAt.getTime()
    )

    const entries: ZipEntryInput[] = []
    const manifestRows: QueueManifestRow[] = []
    const packedTaskIds: string[] = []
    let realBytes = 0

    for (const { task: t, sub } of sorted) {
      const label = `${t.student.name} — «${t.title}»`
      // منبعِ فایل‌ها: چندفایلیِ (اصلی) با fallbackِ تک‌فایلیِ قدیمی
      const sources: FileSource[] =
        sub.files.length > 0
          ? sub.files.map((f) => ({
              fileName: f.fileName,
              filePath: f.filePath,
              fileSize: f.fileSize || 0,
            }))
          : sub.filePath
            ? [{ fileName: sub.fileName || 'documento', filePath: sub.filePath, fileSize: 0 }]
            : []
      if (sources.length === 0) {
        skipped.push({ taskId: t.id, label, reason: 'فایلی برای گرفتن ندارد' })
        continue
      }

      // فایل‌های نشسته در بسته — با بایتِ واقعی برای فهرست
      const packed: { src: FileSource; bytes: number }[] = []
      for (const src of sources) {
        // گاردِ حجمِ واقعی — پیش از هر خواندن (تک‌فایلیِ قدیمی حجمش اعلامی نیست)
        if (realBytes + (src.fileSize || 0) > ARCHIVE_MAX_TOTAL_BYTES) {
          skipped.push({ taskId: t.id, label, reason: 'سقفِ حجمِ بسته پر شد — بسته را بشکن' })
          break
        }
        // بایت‌ها از کلیدِ ذخیره (drv-… یا hex.ext) — همان مسیرِ دورهای ۷۹/۸۲
        const f = await readStoredFile(src.filePath)
        if (!f || !f.buffer || f.buffer.length === 0) {
          skipped.push({
            taskId: t.id,
            label: `${label} — ${src.fileName}`,
            reason: 'بایت‌های فایل بازیابی نشد',
          })
          continue
        }
        realBytes += f.buffer.length
        entries.push({
          name: queueZipEntryPath(t.student.name, t.title, src.fileName),
          data: f.buffer,
          mtime: sub.submittedAt,
        })
        packed.push({ src, bytes: f.buffer.length })
      }
      // تحویلی که هیچ فایلی از آن نشست فهرست نمی‌شود (ردش بالاتر ثبت شده)
      if (packed.length === 0) continue

      packedTaskIds.push(t.id)
      const p = tehranParts(sub.submittedAt)
      manifestRows.push({
        studentName: t.student.name,
        taskTitle: t.title,
        attemptNo: sub.attemptNo ?? 1,
        submittedAtLabel: `${formatJalaliLong(sub.submittedAt)} ساعت ${faDigits(
          `${String(p.h).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`
        )}`,
        fileCount: packed.length,
        totalBytesLabel: formatBytes(packed.reduce((s, x) => s + x.bytes, 0)),
        ageLabel: agingLabel(queueAgeMin(sub.submittedAt)),
        note: sub.note ?? null,
      })
    }

    if (entries.length === 0) {
      return {
        ...empty,
        skipped,
        ok: false,
        status: 400,
        error: 'هیچ فایلی از تحویل‌های انتخابی بازیابی نشد',
      }
    }

    // فهرست — CSV با BOM تا اکسلِ فارسی درست باز کند؛ آخرین مدخلِ بسته
    entries.push({
      name: QUEUE_MANIFEST_NAME,
      data: Buffer.from('\ufeff' + manifestCsv(manifestRows), 'utf8'),
    })
    const zip = buildZip(entries)
    return { ok: true, zip, zipName: queueZipName(new Date()), packedTaskIds, skipped }
  } catch (e) {
    return {
      ...empty,
      ok: false,
      error: e instanceof Error ? e.message.slice(0, 200) : 'خطای ساختِ بستهٔ صف',
    }
  }
}
