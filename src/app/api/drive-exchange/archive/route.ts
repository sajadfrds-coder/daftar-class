import { NextResponse } from 'next/server'
import { teacherContext, canWrite, teacherOnly, errorResponse } from '@/lib/rbac'
import { safeJson } from '@/lib/request-guard'
import { buildExchangeArchive } from '@/lib/drive-exchange'
import { ensureExchangeArchiveSchema } from '@/lib/drive-exchange-archive-schema'
import { parseArchiveIds } from '@/lib/drive-bulk-core'

/**
 * دور ۸۲ (گام ۳) — بستهٔ تصحیح دفتر کل: POST /api/drive-exchange/archive
 *
 * بدنه: { ids: string[] } — شناسهٔ ردیف‌های تیک‌خورده (سقف ۵۰؛ parseArchiveIds).
 * پاسخِ موفق: خودِ فایلِ ZIP (application/zip) + سرصفحه‌های:
 *   X-Archive-Archived — تعدادِ ردیف‌هایی که در بسته نشستند و بایگانی شدند
 *   X-Archive-Skipped  — ردیف‌هایی که بایت‌شان بازیابی نشد (بایگانی نشدند)
 * پاسخِ خطا: { error } با ۴۰۰/۴۰۳/۴۰۴.
 *
 * ستون‌های archived/archivedAt پیش از کوئریِ Prisma با ALTER خودشان را به
 * نمونه‌های قدیمی می‌رسانند (ensureExchangeArchiveSchema — fail-soft؛ همین
 * کار در بوتِ instrumentation و ensureExchangeSchema هم انجام می‌شود).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120 // خواندنِ تا ۵۰ فایل از درایو/دیسک + ساختِ ZIP در حافظه

export async function POST(request: Request) {
  // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقشِ فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    }

    const body = await safeJson<{ ids?: unknown }>(request)
    const { ids, error } = parseArchiveIds(body.ids)
    if (error || ids.length === 0) {
      return NextResponse.json({ error: error || 'حداقل یک سند را انتخاب کن' }, { status: 400 })
    }

    // دور ۷۸/۸۲ — رساندنِ ستون‌های آرشیو پیش از هر کوئریِ Prisma (idempotent)
    await ensureExchangeArchiveSchema()

    const r = await buildExchangeArchive({ id: teacher.id, role: teacher.role }, ids)
    if (!r.ok || !r.zip) {
      return NextResponse.json({ error: r.error || 'ساختِ بسته ناموفق بود' }, { status: r.status ?? 500 })
    }

    // نامِ دوقلویی: fallback اسکی + فرمِ UTF-8 (filename*) برای نامِ فارسی
    const asciiFallback = (r.zipName || 'baste-tasih.zip')
      .replace(/[^\x20-\x7e]/g, '-')
      .replace(/["\\]/g, '')
      .replace(/-+/g, '-')
    const utf8Name = encodeURIComponent(r.zipName || 'baste.zip')
    return new NextResponse(new Uint8Array(r.zip), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Name}`,
        'X-Archive-Archived': String(r.archivedIds.length),
        'X-Archive-Skipped': String(r.skipped.length),
      },
    })
  } catch (e) {
    return errorResponse(e)
  }
}
