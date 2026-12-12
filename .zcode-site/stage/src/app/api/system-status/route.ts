import { NextResponse } from 'next/server'
import { stat } from 'fs/promises'
import path from 'path'
import { db } from '@/lib/db'
import { teacherOnly } from '@/lib/rbac'
import { getDrive } from '@/lib/settings'
import { localUploadStats } from '@/lib/storage'
import { backupStats, loadAutoBackupInfo } from '@/lib/autobackup'
import { spawn } from 'child_process'

/** صفحهٔ وضعیت سیستم — سلامت کلی در یک نگاه */

function hasFfmpeg(): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn('ffmpeg', ['-version'])
    p.on('error', () => resolve(false))
    p.on('close', (code) => resolve(code === 0))
  })
}

export async function GET(request: Request) {
  try {
    // دور ۱۲ — دروازهٔ ورود: آمار زیرساختِ پنل فقط برای استادِ واردشده
    const deny = await teacherOnly(request)
    if (deny) return deny
    const dbPath = path.join(process.cwd(), 'db', 'custom.db')
    let dbBytes = 0
    try {
      dbBytes = (await stat(dbPath)).size
    } catch { /* هنوز ساخته نشده */ }

    const [students, sessions, tasks, submissions, attachments, pushSubs, uploads, backups, backupInfo, drive, ffmpeg] =
      await Promise.all([
        db.student.count({ where: { archived: false } }).catch(() => 0),
        db.session.count().catch(() => 0),
        db.task.count().catch(() => 0),
        db.submission.count().catch(() => 0),
        db.taskAttachment.count().catch(() => 0),
        db.pushSubscription.count().catch(() => 0),
        localUploadStats(),
        backupStats(),
        loadAutoBackupInfo(),
        getDrive(),
        hasFfmpeg(),
      ])

    // شمارش فایل‌های روی درایو
    let driveFiles = 0
    try {
      const rows = await db.$queryRaw<{ cnt: number }[]>`SELECT COUNT(*) as cnt FROM (
        SELECT filePath FROM TaskAttachment WHERE filePath LIKE 'drv-%'
        UNION ALL
        SELECT filePath FROM Submission WHERE filePath LIKE 'drv-%'
        UNION ALL
        SELECT audioPath FROM Submission WHERE audioPath LIKE 'drv-%'
        UNION ALL
        SELECT feedbackAudioPath FROM Submission WHERE feedbackAudioPath LIKE 'drv-%'
        UNION ALL
        SELECT photoPath FROM Student WHERE photoPath LIKE 'drv-%'
      )`
      driveFiles = Number(rows[0]?.cnt ?? 0)
    } catch { /* بی‌اهمیت */ }

    return NextResponse.json({
      dbBytes,
      uploads,
      drive: {
        connected: Boolean(drive?.refreshToken),
        fileCount: driveFiles,
      },
      backups: { ...backups, lastInfo: backupInfo },
      pushSubs,
      ffmpeg,
      counts: { students, sessions, tasks, submissions, attachments },
    })
  } catch (e) {
    console.error('GET /api/system-status error', e)
    return NextResponse.json({ error: 'خطا در دریافت وضعیت سیستم' }, { status: 500 })
  }
}
