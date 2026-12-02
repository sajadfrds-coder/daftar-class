import { NextResponse } from 'next/server'
import { readFile } from 'fs/promises'
import path from 'path'
import { db } from '@/lib/db'

const UPLOAD_DIR = path.join(process.cwd(), 'db', 'uploads')

const EXT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
}

interface Params {
  params: Promise<{ name: string }>
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { name } = await params
    if (!/^[A-Za-z0-9]+\.[A-Za-z0-9]+$/.test(name))
      return NextResponse.json({ error: 'نام فایل نامعتبر است' }, { status: 400 })

    const ext = path.extname(name).toLowerCase()
    const type = EXT_TYPES[ext]
    if (!type) return NextResponse.json({ error: 'این نوع فایل پشتیبانی نمی‌شود' }, { status: 400 })

    const buffer = await readFile(path.join(UPLOAD_DIR, name))

    const { searchParams } = new URL(request.url)
    const headers: Record<string, string> = { 'Content-Type': type }
    if (searchParams.get('download')) {
      // نام اصلی فایل: از تحویلی (فایل یا صدا) یا پیوست تکلیف
      const sub = await db.submission.findFirst({ where: { OR: [{ filePath: name }, { audioPath: name }] } })
      let fileName = sub?.fileName || sub?.audioName || ''
      if (!fileName) {
        const att = await db.taskAttachment.findFirst({ where: { filePath: name } })
        fileName = att?.fileName || name
      }
      headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`
    }

    return new NextResponse(new Uint8Array(buffer), { headers })
  } catch (e) {
    console.error('GET /api/files/[name] error', e)
    return NextResponse.json({ error: 'فایل پیدا نشد' }, { status: 404 })
  }
}
