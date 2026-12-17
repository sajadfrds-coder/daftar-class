import { teacherOnly, teacherContext, canWrite, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { saveFile, deleteStoredFile, getOrCreateStudentDriveFolder } from '@/lib/storage'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp']
const MAX = 4 * 1024 * 1024

interface Params {
  params: Promise<{ id: string }>
}

/** آپلود عکس پروفایل شاگرد — روی درایو (یا لوکال در نبود درایو) */
export async function POST(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    const { id } = await params
    const student = await db.student.findUnique({ where: { id } })
    if (!student) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
    // مرحلهٔ ۱۰ ممیزی (P1) — عکسِ شاگردِ استادِ دیگر → 404
    await assertOwnedStudent(teacher, id)

    const form = await request.formData()
    const file = form.get('file')
    if (!file || typeof file !== 'object' || !('arrayBuffer' in file))
      return NextResponse.json({ error: 'عکسی انتخاب نشده است' }, { status: 400 })
    const f = file as File
    if (f.size === 0) return NextResponse.json({ error: 'فایل خالی است' }, { status: 400 })
    if (f.size > MAX) return NextResponse.json({ error: 'حجم عکس باید کمتر از ۴ مگابایت باشد' }, { status: 400 })
    if (!ALLOWED.includes(f.type))
      return NextResponse.json({ error: 'فقط عکس JPG/PNG/WebP' }, { status: 400 })

    // حذف عکس قبلی
    if (student.photoPath) await deleteStoredFile(student.photoPath)

    // عکس پروفایل هم در پوشهٔ خود شاگرد
    const folder = await getOrCreateStudentDriveFolder(student)
    const key = await saveFile(Buffer.from(await f.arrayBuffer()), f.name || 'photo.jpg', f.type, {
      driveFolderId: folder,
    })
    const updated = await db.student.update({ where: { id }, data: { photoPath: key } })
    void kickSync() // سینک فوری: تغییر وب همان لحظه به نمونهٔ دیگر می‌رود
    return NextResponse.json({ photoPath: updated.photoPath })
  } catch (e) {
    return errorResponse(e)
  }
}

/** حذف عکس پروفایل */
export async function DELETE(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    const { id } = await params
    const student = await db.student.findUnique({ where: { id } })
    if (!student) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
    // مرحلهٔ ۱۰ ممیزی (P1) — حذف عکسِ شاگردِ استادِ دیگر → 404
    await assertOwnedStudent(teacher, id)
    if (student.photoPath) await deleteStoredFile(student.photoPath)
    await db.student.update({ where: { id }, data: { photoPath: null } })
    void kickSync() // سینک فوری: تغییر وب همان لحظه به نمونهٔ دیگر می‌رود
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
