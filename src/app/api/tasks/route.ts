import { NextResponse } from 'next/server'
import { parseBody, taskWriteSchema } from '@/lib/validate'
import { db, schemaReady } from '@/lib/db'
import { teacherContext, canWrite, assertOwnedStudent, HttpError, errorResponse } from '@/lib/rbac'
// نسخهٔ ۱۱: سند تکلیف در درایو شاگرد (اگر درایو وصل و جیمیل ثبت شده باشد)
import { attachTaskToStudentDrive } from '@/lib/task-drive'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل

/**
 * ساخت تکلیف — برای یک یا چند شاگرد همزمان.
 * آیتم‌ها می‌توانند سختی ۱-۳ داشته باشند؛ تکلیف می‌تواند به تحویلِ تکلیفِ دیگری وابسته باشد.
 */
export async function POST(request: Request) {
  try {
    await schemaReady
    // مرحلهٔ ۴ ممیزی (P0): این مسیر تا حالا کاملاً باز بود — استادِ جاری گرفته ولی
    // دور ریخته می‌شد (void teacher) و هر کسی برای هر studentId تکلیف می‌ساخت.
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقشِ تو اجازهٔ تغییر داده ندارد')
    const body = await request.json()
    // مرحلهٔ ۳۰ ممیزی — اعتبارسنجی zod (عنوان/مدت/موعد)
    const v = parseBody(taskWriteSchema, body)
    if (!v.ok) throw new HttpError(400, v.error)

    // یک یا چند شاگرد
    let studentIds: string[] = []
    if (Array.isArray(body.studentIds)) {
      studentIds = body.studentIds.map(String).filter(Boolean)
    } else if (body.studentId) {
      studentIds = [String(body.studentId)]
    }
    if (studentIds.length === 0) return NextResponse.json({ error: 'شاگرد را انتخاب کن' }, { status: 400 })

    const title = String(body.title || '').trim()
    if (!title) return NextResponse.json({ error: 'عنوان تکلیف را بنویس' }, { status: 400 })

    // آیتم‌ها: {text, difficulty} یا متن ساده
    const rawItems: { text?: unknown; difficulty?: unknown }[] | string[] = Array.isArray(body.items)
      ? body.items
      : []
    const items = rawItems
      .map((it) => {
        if (typeof it === 'string') return { text: it.trim(), difficulty: null as number | null }
        const text = String((it as { text?: unknown }).text || '').trim()
        const d = (it as { difficulty?: unknown }).difficulty
        const difficulty = Number.isInteger(d) ? Math.min(3, Math.max(1, Number(d))) : null
        return { text, difficulty }
      })
      .filter((it) => it.text)
    if (items.length === 0) return NextResponse.json({ error: 'حداقل یک مورد به چک‌لیست اضافه کن' }, { status: 400 })

    const dueDate = body.dueDate ? new Date(body.dueDate) : null

    // تکرار هفتگی (اختیاری)
    const recurring = Boolean(body.recurring)
    const recurringWeekday = recurring && Number.isInteger(body.recurringWeekday)
      ? Math.min(6, Math.max(0, Number(body.recurringWeekday)))
      : null
    const recurringDueDays = recurring && Number.isInteger(body.recurringDueDays)
      ? Math.min(14, Math.max(0, Number(body.recurringDueDays)))
      : 3

    // تمرین جفتی/گروهی — تکالیفی که pairId مشترک دارند هم‌تمرین یکدیگرند
    const pair = Boolean(body.pair) && studentIds.length >= 2
    const pairId = pair ? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` : null

    const created: { id: string; studentId: string }[] = []
    for (const studentId of studentIds) {
      // مالکیت: استاد فقط برای شاگردِ خودش؛ شاگردِ استادِ دیگر → 404 (کلِ درخواست)
      await assertOwnedStudent(teacher, studentId)
      const student = await db.student.findUnique({ where: { id: studentId } })
      if (!student) continue

      // تکلیف وابسته — باید متعلق به همان شاگرد باشد
      let dependsOnTaskId: string | null = null
      if (body.dependsOnTaskId) {
        const dep = await db.task.findUnique({ where: { id: String(body.dependsOnTaskId) } })
        if (dep && dep.studentId === studentId) dependsOnTaskId = dep.id
      }

      const task = await db.task.create({
        data: {
          studentId,
          title,
          dueDate: dueDate && !isNaN(dueDate.getTime()) ? dueDate : null,
          recurring,
          recurringWeekday,
          recurringDueDays,
          dependsOnTaskId,
          pairId,
          items: { create: items.map((it, order) => ({ text: it.text, order, difficulty: it.difficulty })) },
        },
      })
      await db.taskEdit.create({
        data: { taskId: task.id, summary: 'تکلیف ساخته شد' },
      })
      created.push({ id: task.id, studentId })
      // درایو (نسخهٔ ۱۱): سند تکلیف در درایو خودِ شاگرد — fire-and-forget تا پاسخ API عقب نیفتد
      void attachTaskToStudentDrive(task.id).catch(() => {})
    }

    if (created.length === 0) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
    void kickSync()
    return NextResponse.json({ tasks: created, count: created.length })
  } catch (e) {
    return errorResponse(e)
  }
}
