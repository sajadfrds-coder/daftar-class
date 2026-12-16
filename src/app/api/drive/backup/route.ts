import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { teacherOnly } from '@/lib/rbac'
import { getDrive } from '@/lib/settings'
import { uploadBackup } from '@/lib/drive'
import { formatJalali } from '@/lib/jalali'
import { SECRET_SETTING_KEYS } from '@/lib/backup-data'
import { randomBytes } from 'crypto'

export async function POST(request: Request) {
  try {
    // دور ۱۲ — دروازهٔ ورود: بکاپ کامل (شامل تنظیمات) فقط برای استادِ واردشده
    const deny = await teacherOnly(request)
    if (deny) return deny
    const drive = await getDrive()
    if (!drive || !drive.refreshToken)
      return NextResponse.json({ error: 'اول گوگل درایو را از تنظیمات متصل کن' }, { status: 400 })

    const [students, sessions, tasks, settings] = await Promise.all([
      db.student.findMany({ include: { sessions: true } }),
      db.session.findMany(),
      db.task.findMany({ include: { items: true, submission: true } }),
      db.setting.findMany(),
    ])

    const backup = {
      exportedAt: new Date().toISOString(),
      version: 1,
      // مرحلهٔ ۳ ممیزی: فقط smtp مستثنی نبود — کلیدهای حیاتیِ دیگر هم به درایو نمی‌روند؛
      // parentToken هم (نشتِ پنل والد) حذف شد.
      students: students.map((s) => ({ ...s, token: undefined, parentToken: undefined })),
      sessions,
      tasks,
      settings: settings.filter((s) => !SECRET_SETTING_KEYS.has(s.key)),
    }

    const fileName = `پشتیبان-دفتر-کلاس-${formatJalali(new Date()).replace(/\//g, '-')}-${randomBytes(3).toString('hex')}.json`
    const link = await uploadBackup(drive, fileName, JSON.stringify(backup, null, 2))

    return NextResponse.json({ ok: true, link, fileName })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'بکاپ درایو ناموفق بود'
    console.error('POST /api/drive/backup error', e)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
