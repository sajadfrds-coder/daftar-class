import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { sendTelegramHtml, markSeenChat, mainKeyboard, escapeTelegramHtml, invalidateNavKbCache } from '@/lib/telegram'
import { getTeacherName } from '@/lib/settings'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل

interface Params {
  params: Promise<{ id: string }>
}

export async function PATCH(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const { id } = await params
    const body = await request.json()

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

    // شاگردِ فعلی قبل از تغییر — برای تشخیصِ «آیدی تازه» و پیام فعال‌سازیِ تلگرام
    const prev = await db.student.findUnique({
      where: { id },
      select: { telegramChatId: true, parentChatId: true },
    })

    const student = await db.student.update({ where: { id }, data })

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
            'با <code>/tareas</code> تکالیفت را ببین و با <code>/clase</code> کلاس بعدی‌ات را.',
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
            'با <code>/tareas</code> تکالیف بازش را ببینید.',
          ].join('\n'),
          { keyboard: mainKeyboard() }
        )
        await markSeenChat(student.parentChatId, `والدِ ${student.name}`)
      }
    } catch { /* پیام فعال‌سازی اختیاری است — ذخیرهٔ پروفایل نباید به آن وابسته باشد */ }

    // سینک فوری (نسخهٔ ۱۵): تغییر وب همان لحظه به نمونهٔ دیگر می‌رود
    void import('@/lib/sync').then(({ kickSync }) => kickSync()).catch(() => {})
    return NextResponse.json({ student })
  } catch (e) {
    console.error('PATCH /api/students/[id] error', e)
    return NextResponse.json({ error: 'ویرایش شاگرد ناموفق بود' }, { status: 500 })
  }
}

export async function DELETE(request: Request, { params }: Params) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const { id } = await params
    // دور ۴ — سنگ‌مزار آبشاری قبل از حذف: entombStudentCascade تا حالا
    // هیچ‌جا صدا زده نمی‌شد (کد مردهٔ دور ۳) — ابر شاگردِ حذف‌شده و همهٔ
    // فرزندانش را در پوش بعدی احیا می‌کرد.
    await (await import('@/lib/tombstones')).entombStudentCascade(id)
    await db.student.delete({ where: { id } })
    // GroupMember رابطهٔ FK ندارد — حذف آبشاری دیتابیس شاملش نمی‌شود؛
    // سنگ‌مزارش در entombStudentCascade ثبت شد، این‌جا خود ردیف‌ها پاک می‌شوند.
    try { await db.groupMember.deleteMany({ where: { studentId: id } }) } catch { /* ignore */ }
    void kickSync()
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('DELETE /api/students/[id] error', e)
    return NextResponse.json({ error: 'حذف شاگرد ناموفق بود' }, { status: 500 })
  }
}
