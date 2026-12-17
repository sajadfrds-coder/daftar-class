import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { entomb } from '@/lib/tombstones'
import { kickSync } from '@/lib/sync'  // سینک فوری پس از نوشتن پنل
import { currentTeacher } from '@/lib/teachers'
import { canWrite } from '@/lib/rbac'
import { saveFile, deleteStoredFile } from '@/lib/storage'

/**
 * کتابخانهٔ منابع مشترک — فایل‌های آموزشی (PDF/صوت/ویدئو) برای همهٔ شاگردها.
 *
 * GET  /api/resources              → همهٔ منابع (همه؛ شاگرد هم می‌تواند ببیند)
 * GET  /api/resources?q=واژه       → جست‌وجو در عنوان/توضیح/برچسب
 * POST /api/resources              → آپلود منبع جدید (فقط استاد) — multipart: file, title, description, tags
 * DELETE /api/resources?id=        → حذف منبع (فقط استاد)
 */

const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'video/mp4': '.mp4',
  'text/plain': '.txt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/zip': '.zip',
}
const MAX_SIZE = 10 * 1024 * 1024

function toDto(r: {
  id: string
  title: string
  description: string | null
  tags: string | null
  fileName: string
  filePath: string
  sizeBytes: number
  createdAt: Date
}) {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    tags: r.tags,
    fileName: r.fileName,
    filePath: r.filePath,
    sizeBytes: r.sizeBytes,
    createdAt: r.createdAt.toISOString(),
  }
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const q = (searchParams.get('q') || '').trim().toLowerCase()

    const all = await db.resource.findMany({ orderBy: { createdAt: 'desc' } })
    const filtered = q
      ? all.filter((r) =>
          [r.title, r.description || '', r.tags || '', r.fileName]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : all
    return NextResponse.json({ resources: filtered.map(toDto) })
  } catch (e) {
    console.error('GET /api/resources error', e)
    return NextResponse.json({ error: 'خطا در دریافت منابع' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    await schemaReady
    const teacher = await currentTeacher(request)
    if (!teacher) return NextResponse.json({ error: 'دسترسی استاد لازم است' }, { status: 401 })
    // مرحلهٔ ۱۲ ممیزی (P1) — viewer فقط‌خواندن: آپلود منبع بسته
    if (!canWrite(teacher.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })

    const form = await request.formData()
    const file = form.get('file')
    if (!file || typeof file !== 'object' || !('arrayBuffer' in file))
      return NextResponse.json({ error: 'فایلی انتخاب نشده است' }, { status: 400 })
    const f = file as File
    if (f.size === 0) return NextResponse.json({ error: 'فایل خالی است' }, { status: 400 })
    if (f.size > MAX_SIZE)
      return NextResponse.json({ error: 'حجم فایل باید کمتر از ۱۰ مگابایت باشد' }, { status: 400 })
    const ext = ALLOWED_TYPES[f.type]
    if (!ext) return NextResponse.json({ error: 'این نوع فایل پشتیبانی نمی‌شود' }, { status: 400 })

    const title = String(form.get('title') || '').trim() || f.name
    const description = String(form.get('description') || '').trim() || null
    const tags = String(form.get('tags') || '').trim() || null

    // منابع در پوشهٔ «کتابخانهٔ کلاس» روی درایو
    const storedKey = await saveFile(Buffer.from(await f.arrayBuffer()), f.name || `resource${ext}`, f.type, {
      compressAudio: true,
    })

    const r = await db.resource.create({
      data: {
        title: title.slice(0, 120),
        description: description ? description.slice(0, 500) : null,
        tags: tags ? tags.slice(0, 200) : null,
        fileName: f.name || storedKey,
        filePath: storedKey,
        sizeBytes: f.size,
      },
    })
    void kickSync() // سینک فوری: منبع تازه در نمونهٔ دیگر هم دیده می‌شود
    return NextResponse.json({ resource: toDto(r) })
  } catch (e) {
    console.error('POST /api/resources error', e)
    return NextResponse.json({ error: 'آپلود منبع ناموفق بود' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    await schemaReady
    const teacher = await currentTeacher(request)
    if (!teacher) return NextResponse.json({ error: 'دسترسی استاد لازم است' }, { status: 401 })
    // مرحلهٔ ۱۲ ممیزی (P1) — viewer فقط‌خواندن: حذف منبع بسته
    if (!canWrite(teacher.role)) return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })

    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id') || ''
    const r = await db.resource.findUnique({ where: { id } })
    if (!r) return NextResponse.json({ error: 'منبع پیدا نشد' }, { status: 404 })
    await entomb('resources', [id])
    await db.resource.delete({ where: { id } })
    await deleteStoredFile(r.filePath).catch(() => {})
    void kickSync() // سینک فوری: حذف منبع در نمونهٔ دیگر هم دیده می‌شود
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('DELETE /api/resources error', e)
    return NextResponse.json({ error: 'حذف منبع ناموفق بود' }, { status: 500 })
  }
}
