import { teacherOnly, teacherContext, canWrite, assertOwnedStudent, HttpError, errorResponse, audit } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { sendTelegramHtml, markSeenChat, mainKeyboard, escapeTelegramHtml, invalidateNavKbCache } from '@/lib/telegram'
import { getTeacherName } from '@/lib/settings'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { entombStudentCascadeTx } from '@/lib/tombstones'

interface Params {
  params: Promise<{ id: string }>
}

/** scope مالکیت: استاد معمولی فقط رکوردهای خودش؛ مالک همه */
function studentScope(ctx: { id: string; role: string }) {
  return ctx.role === 'owner' ? {} : { teacherId: ctx.id }
}

export async function PATCH(request: Request, { params }: Params) {
  // دور ۲۳ (P0-3 — IDOR): قبلاً فقط teacherOnly بود و بعد با id خام update
  // می‌شد — استاد دیگری می‌توانست شاگرد استاد دیگر را ویرایش کند.
  let ctx: Awaited<ReturnType<typeof teacherContext>>
  try {
    ctx = await teacherContext(request)
  } catch {
    return NextResponse.json({ error: 'برای این کار باید وارد شوی', loginRequired: true }, { status: 401 })
  }
  if (!canWrite(ctx.role)) {
    return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر داده ندارد' }, { status: 403 })
  }
  try {
    // مرحلهٔ ۴ ممیزی (P0): scoping — استاد فقط شاگردِ خودش را ویرایش می‌کند
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقشِ تو اجازهٔ تغییر داده ندارد')
    const { id } = await params
    await assertOwnedStudent(teacher, id)
    const body = await request.json()

    // ——— مالکیت قبل از هر تغییری — ۴۰۴ برای رکورد خارج از Scope (نه ۵۰۰ بعد از نوشتن) ———
    const prev = await db.student.findFirst({
      where: { id, ...studentScope(ctx) },
      select: { telegramChatId: true, parentChatId: true, id: true },
    })
    if (!prev) throw new HttpError(404, 'شاگرد پیدا نشد')

    const data: Record<string, string | number | null> = {}
    // ——— دسترسی‌های تفصیلی این شاگرد (نسخهٔ ۱۴) — ربات و وب هر دو از همین تبعیت می‌کنند ———
    if (body.permissions !== undefined) {
      data.permissions =
        body.permissions && typeof body.permissions === 'object' ? JSON.stringify(body.permissions) : null
      invalidateNavKbCache()
    }
    if (body.name !== undefined) data.name = String(body.name).trim()
    if (body.email !== undefined) data.email = body.email ? String(body.email).trim() : null
    if (body.level !== undefined) data.level = body.level ? String(body.level).trim() : null
    if (body.notes !== undefined) data.notes = body.notes ? String(body.notes).trim() : null

    // شناسهٔ تلگرام شاگرد — ورودی دستی استاد (پاک‌سازی: ارقام فارسی، فاصله‌ها)
    // نکتهٔ null: JSON null یا رشتهٔ خالی باید SQL NULL شود، نه رشتهٔ «null»
    if (body.telegramChatId !== undefined) {
      if (body.telegramChatId === null || body.telegramChatId === '') {
        data.telegramChatId = null
      } else {
        const raw = String(body.telegramChatId).replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
        data.telegramChatId = raw.replace(/\s+/g, '').trim() || null
      }
    }

    // ★ فیلدهای پروفایل کامل
    if (body.birthYear !== undefined)
      data.birthYear = body.birthYear === null || body.birthYear === '' ? null : Number(body.birthYear) || null
    // تولد شمسی «ماه/روز» مثل "3/12" — برای پیام تبریک خودکار (۶۰)
    if (body.birthday !== undefined) {
      const raw = String(body.birthday || '')
        .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
        .replace(/[\s.-]/g, '/')
        .trim()
      const m = /^(\d{1,2})\/(\d{1,2})$/.exec(raw)
      data.birthday = m ? `${parseInt(m[1], 10)}/${parseInt(m[2], 10)}` : null
    }
    if (body.goal !== undefined) data.goal = body.goal ? String(body.goal).trim() : null
    if (body.materials !== undefined) data.materials = body.materials ? String(body.materials).trim() : null

    // وضعیت شاگرد: فعال | معلق | تمام‌شده
    if (body.status !== undefined) {
      const st = String(body.status)
      if (['active', 'paused', 'finished'].includes(st)) data.status = st
    }

    // هدف ماهانهٔ تمرین (دقیقه)
    if (body.monthlyGoalMinutes !== undefined) {
      const v = Number(body.monthlyGoalMinutes)
      data.monthlyGoalMinutes = Number.isFinite(v) && v > 0 ? Math.round(v) : null
    }

    // راه‌های تماس والدین + پیوند خانوادگی
    if (body.parentEmail !== undefined)
      data.parentEmail = body.parentEmail ? String(body.parentEmail).trim() : null
    // نکتهٔ null: JSON null باید SQL NULL شود، نه رشتهٔ «null»
    if (body.parentChatId !== undefined) {
      if (body.parentChatId === null || body.parentChatId === '') {
        data.parentChatId = null
      } else {
        const raw = String(body.parentChatId).replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
        data.parentChatId = raw.replace(/\s+/g, '').trim() || null
      }
    }
    if (body.familyKey !== undefined) {
      const fk = body.familyKey ? String(body.familyKey).trim().replace(/\s+/g, '-') : ''
      data.familyKey = fk || null
    }

    // مالکیت در Query هم محکم بسته شود — حتی در update
    const student = await db.student.update({ where: { id: prev.id }, data })

    // ——— پیام فعال‌سازی تلگرام — وقتی استاد آیدی عددی تازه در پروفایل ثبت می‌کند ———
    // از همان لحظه ربات برای شاگرد فعال است؛ این پیام به خودش خبر می‌دهد که وصل شد
    // (کاربر باید قبلاً یک بار به ربات پیام/Start داده باشد — وگرنه تلگرام ارسال را رد می‌کند)
    try {
      const teacherName = await getTeacherName()
      if (student.telegramChatId && student.telegramChatId !== prev?.telegramChatId) {
        await sendTelegramHtml(
          student.telegramChatId,
          [
            `سلام <b>${escapeTelegramHtml(student.name)}</b> عزیز 👋`,
            `فعال شدی! از این لحظه اعلانهای تکلیف و کلاس اسپانیاییِ ${escapeTelegramHtml(teacherName)} همینجا برایت میآید.`,
            '',
            'همهٔ کارها دکمه‌ای‌اند — پنل زیر را ببین 👇',
          ].join('\n'),
          { keyboard: mainKeyboard() }
        )
        await markSeenChat(student.telegramChatId, student.name)
      }
      if (student.parentChatId && student.parentChatId !== prev?.parentChatId) {
        await sendTelegramHtml(
          student.parentChatId,
          [
            'سلام 👋',
            `فعال شدید! از این لحظه گزارش و اعلان کلاسِ <b>${escapeTelegramHtml(student.name)}</b> همینجا برایتان میآید.`,
            '',
            'همهٔ کارها دکمه‌ای‌اند — پنل زیر را ببینید 👇',
          ].join('\n'),
          { keyboard: mainKeyboard() }
        )
        await markSeenChat(student.parentChatId, `والدِ ${student.name}`)
      }
    } catch { /* پیام فعال‌سازی اختیاری است — ذخیرهٔ پروفایل نباید به آن وابسته باشد */ }

    // سینک فوری (نسخهٔ ۱۵): تغییر وب همان لحظه به نمونهٔ دیگر می‌رود
    void import('@/lib/sync').then(({ kickSync }) => kickSync()).catch(() => {})
    // مرحلهٔ ۴ ممیزی (P0): پاسخِ ردیفِ کامل token و parentToken را لو می‌داد —
    // تصاحبِ پنل شاگرد/والدِ استادِ دیگر با همین دو رشته ممکن بود.
    const { token: _t, parentToken: _pt, ...studentDto } = student
    return NextResponse.json({ student: studentDto })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function DELETE(request: Request, { params }: Params) {
  // دور ۲۳ (P0-3): مالکیت + نقش — قبلاً هر استاد واردشده با id خام حذف می‌کرد
  let ctx: Awaited<ReturnType<typeof teacherContext>>
  try {
    ctx = await teacherContext(request)
  } catch {
    return NextResponse.json({ error: 'برای این کار باید وارد شوی', loginRequired: true }, { status: 401 })
  }
  if (!canWrite(ctx.role)) {
    return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ حذف ندارد' }, { status: 403 })
  }
  try {
    // مرحلهٔ ۴ ممیزی (P0): حذفِ شاگردِ استادِ دیگر هم بی‌گیت بود
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقشِ تو اجازهٔ تغییر داده ندارد')
    const { id } = await params
    const student = await db.student.findFirst({
      where: { id, ...studentScope(ctx) },
      select: { id: true },
    })
    if (!student) throw new HttpError(404, 'شاگرد پیدا نشد')

    // دور ۲۳ (P0-4): سوابق مالی (Payment/Package با FK Restrict) مانعِ حذفِ ناقص‌اند.
    // قبلاً Tombstoneها «قبل» از حذف ثبت می‌شدند؛ اگر حذف محلی با Restrict می‌شکست،
    // سنگ‌مزارها رفته بودند و نمونهٔ دیگر سوابق مالی را حذف می‌کرد در حالی که
    // این نمونه نگهشان می‌داشت (واگرایی دو دیتابیس). حالا: اول گارد، بعد تراکنش.
    const [payCount, pakCount] = await Promise.all([
      db.payment.count({ where: { studentId: id } }),
      db.package.count({ where: { studentId: id } }),
    ])
    if (payCount > 0 || pakCount > 0) {
      return NextResponse.json(
        {
          error:
            'این شاگرد سابقهٔ مالی (پرداخت/بسته) دارد — برای حفظ تاریخچهٔ مالی، ابتدا رکوردهای مالی را آرشیو یا تسویه کن، یا شاگرد را به‌جای حذف «آرشیو» کن',
          financialRecords: payCount + pakCount,
        },
        { status: 409 }
      )
    }

    // ——— دور ۲۳ (P0-4): سنگ‌مزار + حذف در «یک» تراکنش ———
    // خطای ثبت Tombstone کل عملیات را fail می‌کند (قبلاً بی‌صدا نادیده می‌شد)؛
    // حذف محلی فقط وقتی Commit می‌شود که سنگ‌مزارها هم ثبت شده باشند —
    // دیگر هیچ سوی واگرایی وجود ندارد.
    await db.$transaction(
      async (tx) => {
        await entombStudentCascadeTx(tx, id)
        await tx.student.delete({ where: { id } })
        // GroupMember رابطهٔ FK ندارد — حذف آبشاری دیتابیس شاملش نمی‌شود؛
        // سنگ‌مزارش در entombStudentCascadeTx ثبت شد، این‌جا خود ردیف‌ها پاک می‌شوند.
        await tx.groupMember.deleteMany({ where: { studentId: id } })
      },
      { timeout: 30_000 }
    )

    await audit({
      actor: { id: ctx.id, name: ctx.name },
      action: 'student-delete',
      entity: 'student',
      entityId: id,
      detail: 'حذف شاگرد با سنگ‌مزار اتمیک (تراکنش)',
    })
    void kickSync()
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
