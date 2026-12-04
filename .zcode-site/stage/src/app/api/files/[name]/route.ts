import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { readStoredFile, isDriveKey } from '@/lib/storage'

/**
 * سرو کردن فایل‌ها — چه روی گوگل درایو (drv-...) و چه لوکال.
 * نام‌های drv-<fileId> از درایو استریم می‌شوند؛ نام‌های hex.ext از دیسک.
 */

interface Params {
  params: Promise<{ name: string }>
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { name } = await params
    // drv-<id> (درایو) یا hex.ext (لوکال)
    const valid = isDriveKey(name) || /^[A-Za-z0-9]+\.[A-Za-z0-9]+$/.test(name)
    if (!valid) return NextResponse.json({ error: 'نام فایل نامعتبر است' }, { status: 400 })

    const stored = await readStoredFile(name)
    if (!stored) return NextResponse.json({ error: 'فایل پیدا نشد' }, { status: 404 })

    const { searchParams } = new URL(request.url)
    const headers: Record<string, string> = {
      'Content-Type': stored.mimeType,
      'Cache-Control': 'private, max-age=3600',
    }
    if (searchParams.get('download')) {
      // نام اصلی فایل: از تحویلی (فایل/صدا/پاسخ صوتی) یا پیوست تکلیف یا عکس پروفایل
      let fileName = ''
      try {
        const sub = await db.submission.findFirst({
          where: {
            OR: [{ filePath: name }, { audioPath: name }, { feedbackAudioPath: name }],
          },
        })
        if (sub) {
          fileName = sub.fileName || sub.audioName || sub.feedbackAudioName || ''
        }
        if (!fileName) {
          const att = await db.taskAttachment.findFirst({ where: { filePath: name } })
          fileName = att?.fileName || ''
        }
        if (!fileName) {
          const st = await db.student.findFirst({ where: { photoPath: name } })
          fileName = st?.name ? `عکس-${st.name}` : ''
        }
      } catch { /* بی‌اهمیت */ }
      headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(fileName || name)}`
    }

    return new NextResponse(new Uint8Array(stored.buffer), { headers })
  } catch (e) {
    console.error('GET /api/files/[name] error', e)
    return NextResponse.json({ error: 'فایل پیدا نشد' }, { status: 404 })
  }
}
