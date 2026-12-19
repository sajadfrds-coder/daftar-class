import { NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { db } from '@/lib/db'
import { currentTeacher, ensureDefaultTeacher } from '@/lib/teachers'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { studentCreateSchema } from '@/lib/api-schemas'  // دور ۳۴ (مرحلهٔ ۳۰): zod
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

export async function POST(request: Request) {
  try {
    await ensureDefaultTeacher()
    // دور ۳۴ (مرحلهٔ ۳۰) — اعتبارسنجی zod؛ پیام‌های فارسی حفظ شد
    const parsed = studentCreateSchema.safeParse(await safeJson<Record<string, any>>(request))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'بدنهٔ درخواست نامعتبر است' }, { status: 400 })
    }
    const body = parsed.data
    const name = body.name

    // استاد جاری — در حالت چند-استاد شاگرد متعلق به اوست
    const teacher = await currentTeacher(request)
    // دور ۲۱: ساخت شاگرد بدون ورود معتبر ممنوع است (قبلاً teacherId:null ذخیره می‌شد)
    if (!teacher) {
      return NextResponse.json({ error: 'برای ساخت شاگرد باید وارد شوی', loginRequired: true }, { status: 401 })
    }

    // کلید خانوادگی (اگر وارد شده باشد) با فرمت تمیز
    const familyKey = body.familyKey ? String(body.familyKey).trim().replace(/\s+/g, '-') : null

    // تولد شمسی «ماه/روز» (۶۰)
    let birthday: string | null = null
    if (body.birthday) {
      const raw = String(body.birthday)
        .replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))
        .replace(/[\s.-]/g, '/')
        .trim()
      const m = /^(\d{1,2})\/(\d{1,2})$/.exec(raw)
      birthday = m ? `${parseInt(m[1], 10)}/${parseInt(m[2], 10)}` : null
    }

    const student = await db.student.create({
      data: {
        name,
        email: body.email ? String(body.email).trim() : null,
        level: body.level ? String(body.level).trim() : null,
        notes: body.notes ? String(body.notes).trim() : null,
        birthYear: Number.isInteger(body.birthYear) ? Number(body.birthYear) : null,
        birthday,
        goal: body.goal ? String(body.goal).trim() : null,
        materials: body.materials ? String(body.materials).trim() : null,
        monthlyGoalMinutes: Number.isFinite(Number(body.monthlyGoalMinutes)) && Number(body.monthlyGoalMinutes) > 0
          ? Math.round(Number(body.monthlyGoalMinutes))
          : null,
        parentEmail: body.parentEmail ? String(body.parentEmail).trim() : null,
        familyKey: familyKey || null,
        teacherId: teacher.id,
        token: randomBytes(32).toString('hex'),
        parentToken: randomBytes(32).toString('hex'),
      },
    })
    void kickSync()
    // مرحلهٔ ۱۱ ممیزی (P1): پاسخ ساخت شاگرد بی‌توکن — توکن‌ها فقط از
    // /api/student-tokens (احراز-هویت‌شده، در لحظهٔ نیاز: QR/کپی/ایمیل) می‌آیند.
    const { token: _t, parentToken: _pt, ...studentDto } = student
    return NextResponse.json({ student: studentDto })
  } catch (e) {
    console.error('POST /api/students error', e)
    return NextResponse.json({ error: 'ثبت شاگرد ناموفق بود' }, { status: 500 })
  }
}
