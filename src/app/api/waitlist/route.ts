import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { teacherContext, canWrite, errorResponse, HttpError } from '@/lib/rbac'
import { randomBytes } from 'crypto'
import { notifyTeacher, escapeTelegramHtml } from '@/lib/telegram'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

// دور ۴۳ — GET کوکی‌محورِ استاد با دادهٔ حساس: پشت CDN عمومی، کش روی URL کلید می‌خورد
// نه کوکی — پاسخِ استادِ اول می‌تواند به استادِ دوم فروخته شود. waitlist اسم/تلفن
// برمی‌گرداند، student-tokens خودِ توکن‌های secret شاگرد را (نشت = پنل کامل شاگرد).
// همان کلاس دور ۴۲؛ الگوی NO_STORE از student-view.
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const

/**
 * فاز ۴ — لیست انتظار / درخواست‌های جدید / کلاس آزمایشی:
 *  GET  → فهرست + آمار
 *  POST → add | update | delete | convert (تبدیل به شاگرد واقعی با لینک)
 */

const STATUSES = ['waitlist', 'trial', 'contacted', 'converted', 'dropped']
export const WAITLIST_LABELS: Record<string, string> = {
  waitlist: 'در انتظار ظرفیت',
  trial: 'کلاس آزمایشی',
  contacted: 'تماس گرفته شد',
  converted: 'ثبت‌نام شد',
  dropped: 'منصرف شد',
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    const entries = await db.waitlistEntry.findMany({
      where: { OR: [{ teacherId: teacher.id }, { teacherId: null }] },
      orderBy: { createdAt: 'desc' },
      take: 200,
    })
    return NextResponse.json({
      entries: entries.map((e) => ({
        id: e.id,
        name: e.name,
        phone: e.phone,
        level: e.level,
        source: e.source,
        status: e.status,
        statusLabel: WAITLIST_LABELS[e.status] || e.status,
        trialAt: e.trialAt?.toISOString() ?? null,
        note: e.note,
        createdAt: e.createdAt.toISOString(),
      })),
    }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    const body = await safeJson<Record<string, any>>(request)
    const action = String(body.action || '')

    // ——— فرم عمومی لندینگ (بدون ورود) ———
    if (action === 'public_request') {
      const name = String(body.name || '').trim()
      const phone = String(body.phone || '').trim()
      if (!name || !phone) throw new HttpError(400, 'نام و شمارهٔ تماس لازم است')
      const e = await db.waitlistEntry.create({
        data: {
          name: name.slice(0, 120),
          phone: phone.slice(0, 40),
          level: body.level ? String(body.level).slice(0, 40) : null,
          source: 'landing',
          note: body.note ? String(body.note).slice(0, 500) : null,
        },
      })
      void notifyTeacher(`🌱 <b>درخواست دمو از صفحهٔ معرفی</b>\n${escapeTelegramHtml(name)} — ${escapeTelegramHtml(phone)}`).catch(() => {})
      void kickSync()
      return NextResponse.json({ ok: true, id: e.id }, { headers: NO_STORE })
    }

    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    if (action === 'add') {
      const name = String(body.name || '').trim()
      if (!name) throw new HttpError(400, 'نام را بنویس')
      const e = await db.waitlistEntry.create({
        data: {
          teacherId: teacher.id,
          name: name.slice(0, 120),
          phone: body.phone ? String(body.phone).slice(0, 40) : null,
          level: body.level ? String(body.level).slice(0, 40) : null,
          status: STATUSES.includes(body.status) ? body.status : 'waitlist',
          trialAt: body.trialAt ? new Date(String(body.trialAt)) : null,
          note: body.note ? String(body.note).slice(0, 500) : null,
        },
      })
      void kickSync()
      return NextResponse.json({ ok: true, id: e.id }, { headers: NO_STORE })
    }

    if (action === 'update') {
      const id = String(body.id || '')
      const e = await db.waitlistEntry.findUnique({ where: { id } })
      if (!e || (e.teacherId && e.teacherId !== teacher.id)) throw new HttpError(404, 'پیدا نشد')
      await db.waitlistEntry.update({
        where: { id },
        data: {
          ...(STATUSES.includes(body.status) ? { status: body.status } : {}),
          ...(body.trialAt !== undefined ? { trialAt: body.trialAt ? new Date(String(body.trialAt)) : null } : {}),
          ...(body.note !== undefined ? { note: String(body.note).slice(0, 500) } : {}),
          ...(body.phone !== undefined ? { phone: String(body.phone).slice(0, 40) } : {}),
        },
      })
      void kickSync()
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    if (action === 'delete') {
      const id = String(body.id || '')
      const e = await db.waitlistEntry.findUnique({ where: { id } })
      if (!e || (e.teacherId && e.teacherId !== teacher.id)) throw new HttpError(404, 'پیدا نشد')
      await entomb('waitlist', [id])
      await db.waitlistEntry.delete({ where: { id } })
      void kickSync()
      return NextResponse.json({ ok: true }, { headers: NO_STORE })
    }

    // تبدیل به شاگرد واقعی
    if (action === 'convert') {
      const id = String(body.id || '')
      const e = await db.waitlistEntry.findUnique({ where: { id } })
      if (!e || (e.teacherId && e.teacherId !== teacher.id)) throw new HttpError(404, 'پیدا نشد')
      const token = randomBytes(14).toString('base64url')
      const student = await db.student.create({
        data: {
          name: e.name,
          level: e.level,
          token,
          teacherId: teacher.id,
          notes: e.phone ? `تماس: ${e.phone}` : null,
          ...(e.note ? { notes: `${e.phone ? `تماس: ${e.phone}\n` : ''}${e.note}` } : {}),
        },
      })
      await db.waitlistEntry.update({ where: { id }, data: { status: 'converted' } })
      void kickSync()
      return NextResponse.json({ ok: true, studentId: student.id, token }, { headers: NO_STORE })
    }

    throw new HttpError(400, 'عملیات نامعتبر است')
  } catch (e) {
    return errorResponse(e)
  }
}
