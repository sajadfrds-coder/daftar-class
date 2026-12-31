import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, errorResponse } from '@/lib/rbac'
import { safeJson } from '@/lib/request-guard'
import { buildQueueArchive } from '@/lib/queue-archive'
import { parseQueueArchiveIds } from '@/lib/grading-queue'

/**
 * دور ۹۱ — بستهٔ تصحیح صف: POST /api/tasks/queue/archive
 *
 * بدنه: { taskIds: string[] } — تحویل‌های تیک‌خوردهٔ صف (سقف ۵۰).
 * پاسخِ موفق: خودِ فایلِ ZIP (application/zip) + سرصفحه‌های:
 *   X-Queue-Archive-Packed  — تکلیف‌هایی که فایل‌هایشان در بسته نشست
 *   X-Queue-Archive-Skipped — ردیف‌های ردشده (مالکیت/وضعیت/بایت/سقف)
 * پاسخِ خطا: { error } با ۴۰۰/۴۰۴.
 *
 * ساختارِ ZIP: «شاگرد/تکلیف/فایل» + فهرستِ CSV (BOM — اکسل فارسی).
 *
 * فقط خواندن: هیچ وضعیت تکلیفی عوض نمی‌شود — تصمیمِ بررسی/برگشت با
 * کنش‌های گروهی همان صف می‌ماند (دانلود ≠ داوری). به همین دلیل نقشِ
 * فقط‌خواندن هم می‌تواند بگیرد: ردیف‌های صف را از قبل می‌بیند (GET)،
 * گرفتنِ همان فایل‌ها امتیازِ تازه‌ای نمی‌دهد (هم‌قاموسِ دکمه‌های دانلودِ
 * خودِ ردیف‌ها). بستهٔ دفتر کل (دور ۸۲) چون ردیف‌ها را «بایگانی» می‌کرد
 * canWrite می‌خواست؛ این‌جا کنشی نیست که بنویسد.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120 // تا ۵۰ تحویل × چند فایل از درایو/دیسک + ZIP در حافظه

export async function POST(request: Request) {
  // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const teacher = await teacherContext(request)

    const body = await safeJson<{ taskIds?: unknown }>(request)
    const { ids, error } = parseQueueArchiveIds(body.taskIds)
    if (error || ids.length === 0) {
      return NextResponse.json({ error: error || 'فهرست تکالیف خالی است' }, { status: 400 })
    }

    const r = await buildQueueArchive({ id: teacher.id, role: teacher.role }, ids)
    if (!r.ok || !r.zip) {
      return NextResponse.json(
        { error: r.error || 'ساختِ بسته ناموفق بود' },
        { status: r.status ?? 500 }
      )
    }

    // نامِ دوقلویی: fallback اسکی + فرمِ UTF-8 (filename*) برای نامِ فارسی
    const asciiFallback = (r.zipName || 'baste-saf.zip')
      .replace(/[^\x20-\x7e]/g, '-')
      .replace(/["\\]/g, '')
      .replace(/-+/g, '-')
    const utf8Name = encodeURIComponent(r.zipName || 'baste.zip')
    return new NextResponse(new Uint8Array(r.zip), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Name}`,
        'X-Queue-Archive-Packed': String(r.packedTaskIds.length),
        'X-Queue-Archive-Skipped': String(r.skipped.length),
      },
    })
  } catch (e) {
    return errorResponse(e)
  }
}
