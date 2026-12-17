import { teacherOnly, teacherContext, canWrite } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { kickSync } from '@/lib/sync'  // دور ۱۲: حذف همان لحظه به ابر برود نه با برگشتن echo

/** قالب‌های تکلیف — فهرست */
export async function GET(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const templates = await db.taskTemplate.findMany({ orderBy: { createdAt: 'desc' } })
    return NextResponse.json(
      templates.map((t) => ({
        id: t.id,
        name: t.name,
        items: JSON.parse(t.items) as string[],
        createdAt: t.createdAt.toISOString(),
      }))
    )
  } catch (e) {
    console.error('GET /api/templates error', e)
    return NextResponse.json({ error: 'خطا در دریافت قالب‌ها' }, { status: 500 })
  }
}

/** ذخیرهٔ قالب جدید { name, items: string[] } */
export async function POST(request: Request) {
    const deny = await teacherOnly(request)
    if (deny) return deny
    // مرحلهٔ ۱۲ ممیزی (P1) — viewer فقط‌خواندن: mutation بدون canWrite بسته
    const _t12 = await teacherContext(request)
    if (!canWrite(_t12.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
  try {
    const body = await request.json()
    const name = String(body.name || '').trim()
    const items: string[] = Array.isArray(body.items)
      ? body.items.map((t: unknown) => String(t).trim()).filter(Boolean)
      : []
    if (!name) return NextResponse.json({ error: 'نام قالب را بنویس' }, { status: 400 })
    if (items.length === 0) return NextResponse.json({ error: 'قالب باید حداقل یک مورد داشته باشد' }, { status: 400 })

    const tpl = await db.taskTemplate.create({
      data: { name, items: JSON.stringify(items) },
    })
    return NextResponse.json({
      template: { id: tpl.id, name: tpl.name, items, createdAt: tpl.createdAt.toISOString() },
    })
  } catch (e) {
    console.error('POST /api/templates error', e)
    return NextResponse.json({ error: 'ذخیرهٔ قالب ناموفق بود' }, { status: 500 })
  }
}

/** حذف قالب ?id= */
export async function DELETE(request: Request) {
    const deny = await teacherOnly(request)
    if (deny) return deny
    // مرحلهٔ ۱۲ ممیزی (P1) — viewer فقط‌خواندن: mutation بدون canWrite بسته
    const _t12 = await teacherContext(request)
    if (!canWrite(_t12.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
  try {
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id') || ''
    if (!id) return NextResponse.json({ error: 'قالب پیدا نشد' }, { status: 400 })
    // دور ۱۲ — سنگ‌مزار: بدون این، کپی ابری قالب با پوش بعدی زنده برمی‌گشت
    // و قالبِ حذف‌شده برای استاد «برمی‌آمد» — حذف با echo برعکس می‌شد.
    await entomb('templates', [id])
    await db.taskTemplate.delete({ where: { id } })
    void kickSync()
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('DELETE /api/templates error', e)
    return NextResponse.json({ error: 'حذف قالب ناموفق بود' }, { status: 500 })
  }
}
