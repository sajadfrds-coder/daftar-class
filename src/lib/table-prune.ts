/**
 * مرحلهٔ ۲۷ ممیزی — نگهداشت جدول‌های بدون prune.
 * AuditLog و AIJob هرگز کوچک نمی‌شدند (bot-stats فقط BotEvent را ۲۰۰۰ نگه
 * می‌داشت). این‌جا هرسِ زمان‌بندی‌شده: AuditLog ۹۰ روز، AIJob تمام‌شدهٔ ۳۰ روز.
 * هر دو در runMaintenance صدا می‌شوند و با پرچم CAS یک‌بار در شب اجرا می‌شوند
 * (دو پروسهٔ موازی هر دو کارِ روز را دوبار اجرا نمی‌کنند).
 */
import { readFile } from 'fs/promises'
import path from 'path'
import { db } from '@/lib/db'
import { claimSettingFlag } from '@/lib/settings'

const AUDIT_LOG_TTL_DAYS = 90
// همان فرمول src/lib/storage.ts — UPLOAD_DIR آن‌جا صادر نمی‌شود
const UPLOAD_DIR = path.join(process.cwd(), 'db', 'uploads')
const AIJOB_DONE_TTL_DAYS = 30

/** هرس روزانهٔ جداول رشدکننده — داخل runMaintenance، هر خطایش خودش گرفته می‌شود */
export async function pruneGrowingTables(): Promise<{ auditLogs: number; aiJobs: number }> {
  const today = new Date().toISOString().slice(0, 10)
  const claimed = await claimSettingFlag('lastTablePruneDay', { day: today })
  if (!claimed) return { auditLogs: 0, aiJobs: 0 }

  const auditCut = new Date(Date.now() - AUDIT_LOG_TTL_DAYS * 24 * 3600_000)
  const jobCut = new Date(Date.now() - AIJOB_DONE_TTL_DAYS * 24 * 3600_000)

  // AuditLog: هرچ قدیمی — ردیابیِ دمِ ۹۰ روزه کفایت تشخیصی دارد
  const auditLogs = await db.auditLog.deleteMany({ where: { at: { lt: auditCut } } })

  // AIJob: فقط شروع‌شده/خطا/انجام‌شده؛ pending نه (شاید در صفِ اینستنسِ دیگری است)
  const aiJobs = await db.aIJob.deleteMany({
    where: { AND: [{ at: { lt: jobCut } }, { status: { in: ['done', 'error', 'cancelled'] } }] },
  })

  return { auditLogs: auditLogs.count, aiJobs: aiJobs.count }
}

/**
 * مرحلهٔ ۲۷ ممیزی — گزارش پیوست‌های شکسته بعد از سینک.
 * کلیدهای لوکال (hex.ext که فایلش در UPLOAD_DIR دیگری است) بعد از سینک به
 * نمونهٔ مقابل می‌رسند و فایلشان آن‌جا نیست. درخواستِ خواندن چنین فایلی
 * ۴۰۴ می‌گیرد بی‌آنکه کسی بداند چرا. این تابع پیوست‌های مسیر-لوکال را
 * شمرده و یک‌بار در روز در syncLastError گزارش می‌کند.
 */
export async function reportBrokenLocalAttachments(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10)
  const claimed = await claimSettingFlag('lastBrokenAttachReportDay', { day: today })
  if (!claimed) return

  // پیوست با کلید لوکال (نه drv-...) — روی این نمونه فایلش به دیسک نیست
  const atts = await db.taskAttachment.findMany({
    where: { filePath: { not: { startsWith: 'drv-' } } },
    select: { id: true, filePath: true },
    take: 500,
  })
  const broken: string[] = []
  for (const a of atts) {
    // همان اعتبارسنجی سرو فایل: hex.ext معتبر شکل است ولی فایل ممکن است نباشد
    if (/^[A-Za-z0-9]+\.[A-Za-z0-9]+$/.test(a.filePath) && !(await fileReadable(a.filePath))) {
      broken.push(a.id)
    }
  }
  if (broken.length > 0) {
    const { setSetting } = await import('./settings')
    await setSetting(
      'syncLastError',
      `broken-attachments: ${broken.length}+ پیوست با کلید لوکال بی‌فایل است (فایل روی نمونهٔ دیگر مانده — گوگل درایو را وصل کنید تا فایل‌ها به درایو برسند)`.slice(0, 200),
    )
  }
}

async function fileReadable(key: string): Promise<boolean> {
  try {
    const resolved = path.resolve(UPLOAD_DIR, key)
    if (!resolved.startsWith(UPLOAD_DIR + path.sep)) return false
    await readFile(resolved)
    return true
  } catch {
    return false
  }
}
