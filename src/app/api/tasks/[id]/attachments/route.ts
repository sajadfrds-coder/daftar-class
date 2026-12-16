import { teacherOnly, teacherContext, canWrite, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { saveFile, deleteStoredFile, getOrCreateStudentDriveFolder } from '@/lib/storage'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل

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

const MAX_FILE_SIZE = 25 * 1024 * 1024 // نسخهٔ ۳۲ — ۲۵ مگابایت

// نسخهٔ ۳۲ — هر نوع محتوایی مجاز؛ فقط پسوندهای اجرایی خطرناک رد می‌شوند
const BLOCKED_EXTS = new Set(['exe', 'dll', 'bat', 'cmd', 'com', 'scr', 'msi', 'jar', 'apk', 'app', 'sh', 'ps1', 'vbs'])

function extForFile(name: string | null, mime: string): string {
  const known = ALLOWED_TYPES[mime]
  if (known) return known
  const fromName = name && /\.[A-Za-z0-9]{1,6}$/.test(name) ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : ''
  if (fromName && /^[a-z0-9]{1,6}$/.test(fromName)) return '.' + fromName
  return '.bin'
}

interface Params {
  params: Promise<{ id: string }>
}

/** آپلود پیوست تمرین (PDF/عکس/صوت) — ذخیره روی گوگل درایو (fallback لوکال) */
export async function POST(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    const { id } = await params
    const task = await db.task.findUnique({ where: { id } })
    if (!task) return NextResponse.json({ error: 'تکلیف پیدا نشد' }, { status: 404 })
    // مرحلهٔ ۱۰ ممیزی (P1) — پیوست روی تکلیفِ شاگردِ استادِ دیگر → 404
    await assertOwnedStudent(teacher, task.studentId)

    const form = await request.formData()
    const file = form.get('file')
    if (!file || typeof file !== 'object' || !('arrayBuffer' in file))
      return NextResponse.json({ error: 'فایلی انتخاب نشده است' }, { status: 400 })
    const f = file as File
    if (f.size === 0) return NextResponse.json({ error: 'فایل خالی است' }, { status: 400 })
    if (f.size > MAX_FILE_SIZE)
      return NextResponse.json({ error: 'حجم فایل باید کمتر از ۲۵ مگابایت باشد' }, { status: 400 })
    const ext = extForFile(f.name, f.type)
    if (BLOCKED_EXTS.has(ext.replace('.', '').toLowerCase()))
      return NextResponse.json({ error: 'فایل‌های اجرایی/اسکریپت قابل ارسال نیستند' }, { status: 400 })

    // ★ همهٔ فایل‌ها روی درایو ذخیره می‌شوند (اگر وصل باشد) — وگرنه لوکال
    // پیوست تمرین در پوشهٔ اختصاصی همان شاگرد
    const student = await db.student.findUnique({ where: { id: task.studentId } })
    const folder = student ? await getOrCreateStudentDriveFolder(student) : undefined
    const storedKey = await saveFile(Buffer.from(await f.arrayBuffer()), f.name || `attachment${ext}`, f.type, {
      compressAudio: true,
      driveFolderId: folder,
    })

    const att = await db.taskAttachment.create({
      data: { taskId: id, fileName: f.name || storedKey, filePath: storedKey },
    })
    await db.taskEdit.create({
      data: { taskId: id, summary: `پیوست «${att.fileName}» اضافه شد` },
    }).catch(() => {})
    void kickSync() // سینک فوری: پیوست تازه در نمونهٔ دیگر هم دیده می‌شود
    return NextResponse.json({ attachment: { id: att.id, fileName: att.fileName, filePath: att.filePath } })
  } catch (e) {
    return errorResponse(e)
  }
}

/** حذف پیوست ?att= */
export async function DELETE(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    const { id } = await params
    const { searchParams } = new URL(request.url)
    const attId = searchParams.get('att') || ''
    const att = await db.taskAttachment.findFirst({ where: { id: attId, taskId: id } })
    if (!att) return NextResponse.json({ error: 'پیوست پیدا نشد' }, { status: 404 })
    // مرحلهٔ ۱۰ ممیزی (P1) — حذف پیوستِ تکلیفِ استادِ دیگر → 404
    const task = await db.task.findUnique({ where: { id }, select: { studentId: true } })
    if (task) await assertOwnedStudent(teacher, task.studentId)
    await entomb('attachments', [att.id])
    await db.taskAttachment.delete({ where: { id: att.id } })
    // حذف از درایو یا لوکال — best-effort
    await deleteStoredFile(att.filePath)
    void kickSync() // سینک فوری: حذف پیوست در نمونهٔ دیگر هم دیده می‌شود
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
