import { teacherOnly, teacherContext, canWrite, assertOwnedRow, audit, errorResponse, HttpError } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { handoutCreateSchema } from '@/lib/api-schemas'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { analyzeHandoutContent, parseHandoutAnalysis, computeHandoutReach, type HandoutAnalysis } from '@/lib/ai'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

/**
 * جزوات استاد — نسخهٔ ۷
 *
 * GET    /api/handouts                 → فهرست جزوات با تحلیل AI
 * POST   /api/handouts                 → جزوهٔ جدید + تحلیل خودکار AI  {title, level, tags, content}
 * PATCH  /api/handouts                 → ویرایش {id, ...} + تحلیل دوباره اگر متن عوض شد یا reanalyze=true
 * DELETE /api/handouts?id=             → حذف جزوه
 *
 * همهٔ مسیرها فقط با دسترسی استادِ نویسنده.
 */

/** تحلیل جزوه — منبع واحد: parseHandoutAnalysis در ai.ts (شامل topics؛ تحلیل‌های قدیمی → جایگزین grammarPoints) */
const parseAnalysis = parseHandoutAnalysis

function toDto(h: {
  id: string
  teacherId: string | null
  title: string
  level: string | null
  tags: string | null
  content: string
  analysis: string | null
  analyzedAt: Date | null
  createdAt: Date
}, withContent = false) {
  return {
    id: h.id,
    title: h.title,
    level: h.level,
    tags: h.tags,
    content: withContent ? h.content : h.content.slice(0, 160),
    contentLength: h.content.length,
    analysis: parseAnalysis(h.analysis),
    analyzedAt: h.analyzedAt?.toISOString() ?? null,
    createdAt: h.createdAt.toISOString(),
  }
}

export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    // مرحلهٔ ۱۰ ممیزی (P1) — فید جزوه فقط مالِ استادِ خودش (owner همه)؛
    // قبلاً findMany بدون where بود → هر استادی جزواتِ همهٔ اساتید را می‌دید.
    const [rows, reach] = await Promise.all([
      db.handout.findMany({
        where: teacher.role === 'owner' ? {} : { teacherId: teacher.id },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      computeHandoutReach(teacher.id).catch(() => null),
    ])
    return NextResponse.json({
      handouts: rows.map((h) => toDto(h)),
      reach: reach?.byHandout ?? {},
      students: reach?.students ?? [],
    })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    const body = await safeJson<Record<string, any>>(request)
    // دور ۳۵ — zod: عنوان/محتوا با سقف طول؛ قید «حداقل ۴۰ نویسه» همچنان این‌جا
    const hv = handoutCreateSchema.safeParse(body)
    if (!hv.success) throw new HttpError(400, hv.error.issues[0]?.message ?? 'عنوان جزوه را بنویس')
    const title = hv.data.title
    const content = hv.data.content
    const level = hv.data.level ?? null
    const tags = hv.data.tags ?? null
    if (content.length < 40) throw new HttpError(400, 'متن جزوه خیلی کوتاه است — حداقل چند جمله آموزشی بنویس')

    const row = await db.handout.create({
      data: {
        teacherId: teacher.id,
        title: title.slice(0, 160),
        level,
        tags: tags ? tags.slice(0, 200) : null,
        content: content.slice(0, 20000),
      },
    })

    // تحلیل خودکار — جزوه بدون تحلیل، در فیدبک متن روزانه کم‌اثر است
    let analysisError: string | null = null
    try {
      const r = await analyzeHandoutContent(row.content, row.title, row.level, teacher.id)
      await db.handout.update({
        where: { id: row.id },
        data: { analysis: JSON.stringify(r.data), analyzedAt: new Date() },
      })
      row.analysis = JSON.stringify(r.data)
      row.analyzedAt = new Date()
    } catch (e) {
      analysisError = e instanceof Error ? e.message.slice(0, 120) : String(e)
    }

    await audit({ actor: teacher, action: 'handout_create', entity: 'Handout', entityId: row.id, detail: title.slice(0, 80) })
    void kickSync()
    return NextResponse.json({ ok: true, handout: toDto({ ...row, analysis: row.analysis }, true), analysisError })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function PATCH(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    const body = await safeJson<Record<string, any>>(request)
    const id = String(body.id || '')
    const row = await db.handout.findUnique({ where: { id } })
    if (!row) throw new HttpError(404, 'جزوه پیدا نشد')
    // مرحلهٔ ۱۰ ممیزی (P1) — ویرایش جزوهٔ استادِ دیگر → 404
    await assertOwnedRow(teacher, 'handout', id)

    const title = body.title !== undefined ? String(body.title).trim() : row.title
    const content = body.content !== undefined ? String(body.content).trim() : row.content
    const level = body.level !== undefined ? (String(body.level).trim() || null) : row.level
    const tags = body.tags !== undefined ? (String(body.tags).trim() || null) : row.tags
    if (!title) throw new HttpError(400, 'عنوان خالی نباشد')
    if (content.length < 40) throw new HttpError(400, 'متن جزوه خیلی کوتاه است')

    const contentChanged = content !== row.content || level !== row.level
    const reanalyze = body.reanalyze === true || contentChanged

    await db.handout.update({
      where: { id },
      data: {
        title: title.slice(0, 160),
        content: content.slice(0, 20000),
        level,
        tags,
        // اگر قرار است دوباره تحلیل شود، تحلیل قبلی موقتی بی‌اعتبار می‌شود
        analysis: reanalyze ? null : row.analysis,
        analyzedAt: reanalyze ? null : row.analyzedAt,
      },
    })

    let analysisError: string | null = null
    if (reanalyze) {
      try {
        const r = await analyzeHandoutContent(content, title, level, teacher.id)
        await db.handout.update({ where: { id }, data: { analysis: JSON.stringify(r.data), analyzedAt: new Date() } })
      } catch (e) {
        analysisError = e instanceof Error ? e.message.slice(0, 120) : String(e)
      }
    }

    await audit({ actor: teacher, action: 'handout_update', entity: 'Handout', entityId: id })
    const fresh = await db.handout.findUnique({ where: { id } })
    void kickSync()
    return NextResponse.json({ ok: true, handout: fresh ? toDto(fresh, true) : null, reanalyzed: reanalyze, analysisError })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function DELETE(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) throw new HttpError(403, 'نقش فقط‌خواندن اجازهٔ تغییر ندارد')

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id') || ''
    const row = await db.handout.findUnique({ where: { id } })
    if (!row) throw new HttpError(404, 'جزوه پیدا نشد')
    // مرحلهٔ ۱۰ ممیزی (P1) — حذف جزوهٔ استادِ دیگر → 404
    await assertOwnedRow(teacher, 'handout', id)
    const kids = await db.handoutAssignment.findMany({ where: { handoutId: id }, select: { id: true } })
    await entomb('handouts', [id])
    await entomb('handoutAssignments', kids.map((r) => r.id))
    await db.handout.delete({ where: { id } })
    await audit({ actor: teacher, action: 'handout_delete', entity: 'Handout', entityId: id, detail: row.title.slice(0, 80) })
    void kickSync()
    return NextResponse.json({ ok: true })
  } catch (e) {
    return errorResponse(e)
  }
}
