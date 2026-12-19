import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherContext, canWrite, assertOwnedStudent, HttpError, errorResponse } from '@/lib/rbac'
// نسخهٔ ۱۱: سند تکلیف در درایو شاگرد (اگر درایو وصل و جیمیل ثبت شده باشد)
import { attachTaskToStudentDrive } from '@/lib/task-drive'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { taskCreateSchema } from '@/lib/api-schemas'  // دور ۳۴ (مرحلهٔ ۳۰): zod
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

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
    // دور ۳۴ (مرحلهٔ ۳۰) — اعتبارسنجی zod: همان قواعد دستیِ قبلی، حالا با
    // اسکیمای واحد و پیام خطای فارسی؛ بدنهٔ غلط همان 400 قبلی را می‌گیرد.
    const parsed = taskCreateSchema.safeParse(await safeJson<Record<string, any>>(request))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'بدنهٔ درخواست نامعتبر است' }, { status: 400 })
    }
    const { studentIds, title, items, recurring } = parsed.data
    const dueDate = parsed.data.dueDate ?? null
    const recurringWeekday = recurring ? (parsed.data.recurringWeekday ?? null) : null
    const recurringDueDays = recurring ? (parsed.data.recurringDueDays ?? 3) : 3
    if (studentIds.length === 0) return NextResponse.json({ error: 'شاگرد را انتخاب کن' }, { status: 400 })

    // تمرین جفتی/گروهی — تکالیفی که pairId مشترک دارند هم‌تمرین یکدیگرند
    const pair = Boolean(parsed.data.pair) && studentIds.length >= 2
    const pairId = pair ? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` : null

    const created: { id: string; studentId: string }[] = []
    for (const studentId of studentIds) {
      // مالکیت: استاد فقط برای شاگردِ خودش؛ شاگردِ استادِ دیگر → 404 (کلِ درخواست)
      await assertOwnedStudent(teacher, studentId)
      const student = await db.student.findUnique({ where: { id: studentId } })
      if (!student) continue

      // تکلیف وابسته — باید متعلق به همان شاگرد باشد
      let dependsOnTaskId: string | null = null
      if (parsed.data.dependsOnTaskId) {
        const dep = await db.task.findUnique({ where: { id: String(parsed.data.dependsOnTaskId) } })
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
