import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import {
  ensureDefaultTeacher,
  currentTeacher,
  listTeachers,
  verifyPassword,
  hashPassword,
  clearTeacherCookie,
  setTeacherCookie,
} from '@/lib/teachers'

/**
 * حالت چند-استاد:
 *  GET  → استاد جاری + فهرست استادها + نیاز به ورود؟
 *  POST → login | logout | add | remove
 */

export async function GET(request: Request) {
  try {
    await ensureDefaultTeacher()
    const current = await currentTeacher(request)
    const teachers = await listTeachers()
    return NextResponse.json({
      current,
      teachers,
      loginRequired: current === null,
    })
  } catch (e) {
    console.error('GET /api/auth error', e)
    return NextResponse.json({ error: 'خطا در دریافت وضعیت ورود' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    await ensureDefaultTeacher()
    const body = await request.json()
    const action = String(body.action || '')

    if (action === 'login') {
      const name = String(body.name || '').trim()
      const password = String(body.password || '')
      const teacher = await db.teacher.findUnique({ where: { name } })
      if (!teacher || !verifyPassword(password, teacher.passwordHash)) {
        return NextResponse.json({ error: 'نام یا رمز استاد درست نیست' }, { status: 401 })
      }
      const res = NextResponse.json({ ok: true, teacher: { id: teacher.id, name: teacher.name } })
      setTeacherCookie(res, teacher.id)
      return res
    }

    if (action === 'logout') {
      const res = NextResponse.json({ ok: true })
      clearTeacherCookie(res)
      return res
    }

    if (action === 'add') {
      // فقط مالک (owner) می‌تواند استاد اضافه کند — فاز ۰
      const current = await currentTeacher(request)
      const currentRow = current ? await db.teacher.findUnique({ where: { id: current.id } }) : null
      const isOwner = currentRow?.role === 'owner' || (current && !current.hasPassword)
      if (!current || !isOwner) {
        return NextResponse.json({ error: 'فقط مالک آموزشگاه می‌تواند استاد اضافه کند' }, { status: 403 })
      }
      const name = String(body.name || '').trim()
      const password = String(body.password || '')
      const role = body.role === 'viewer' ? 'viewer' : 'teacher'
      if (!name) return NextResponse.json({ error: 'نام استاد را بنویس' }, { status: 400 })
      if (password.length < 4) return NextResponse.json({ error: 'رمز حداقل ۴ نویسه باشد' }, { status: 400 })
      const exists = await db.teacher.findUnique({ where: { name } })
      if (exists) return NextResponse.json({ error: 'استادی با این نام هست' }, { status: 400 })
      const teacher = await db.teacher.create({
        data: {
          name,
          passwordHash: hashPassword(password),
          role,
          // دسترسی‌های تفصیلی (نسخهٔ ۱۴) — اگر مالک هنگام ساخت تعیین کرد
          ...(body.permissions && typeof body.permissions === 'object' ? { permissions: JSON.stringify(body.permissions) } : {}),
        },
      })
      return NextResponse.json({ ok: true, teacher: { id: teacher.id, name } })
    }

    // ——— نسخهٔ ۱۴: به‌روزرسانی نقش/دسترسی‌های یک استاد (فقط مالک) ———
    if (action === 'update') {
      const current = await currentTeacher(request)
      const currentRow = current ? await db.teacher.findUnique({ where: { id: current.id } }) : null
      const isOwner = currentRow?.role === 'owner' || (current && !current.hasPassword)
      if (!current || !isOwner) {
        return NextResponse.json({ error: 'فقط مالک آموزشگاه می‌تواند دسترسی‌ها را تغییر دهد' }, { status: 403 })
      }
      const id = String(body.id || '')
      const target = await db.teacher.findUnique({ where: { id } })
      if (!target) return NextResponse.json({ error: 'پیدا نشد' }, { status: 404 })
      if (target.passwordHash === '-') {
        return NextResponse.json({ error: 'حساب مالک اصلی همیشه همه‌چیز را دارد' }, { status: 400 })
      }
      const data: { role?: string; permissions?: string } = {}
      if (body.role !== undefined) {
        data.role = body.role === 'owner' ? 'owner' : body.role === 'viewer' ? 'viewer' : 'teacher'
      }
      if (body.permissions && typeof body.permissions === 'object') {
        data.permissions = JSON.stringify(body.permissions)
      }
      await db.teacher.update({ where: { id }, data })
      return NextResponse.json({ ok: true })
    }

    if (action === 'remove') {
      const current = await currentTeacher(request)
      const currentRow = current ? await db.teacher.findUnique({ where: { id: current.id } }) : null
      const isOwner = currentRow?.role === 'owner' || (current && !current.hasPassword)
      if (!current || !isOwner) {
        return NextResponse.json({ error: 'فقط مالک آموزشگاه می‌تواند استاد حذف کند' }, { status: 403 })
      }
      const id = String(body.id || '')
      const target = await db.teacher.findUnique({ where: { id } })
      if (!target) return NextResponse.json({ error: 'پیدا نشد' }, { status: 404 })
      if (target.id === current.id) {
        return NextResponse.json({ error: 'حساب اصلی قابل حذف نیست' }, { status: 400 })
      }
      // شاگردهایش به استاد اصلی برمی‌گردند
      await db.student.updateMany({ where: { teacherId: id }, data: { teacherId: current.id } })
      await entomb('teachers', [id])
      await db.teacher.delete({ where: { id } })
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'عملیات نامعتبر است' }, { status: 400 })
  } catch (e) {
    console.error('POST /api/auth error', e)
    return NextResponse.json({ error: 'عملیات ورود ناموفق بود' }, { status: 500 })
  }
}
