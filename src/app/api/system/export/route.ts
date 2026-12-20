import { NextResponse } from 'next/server'
import {
  exportStudents, exportSessions, exportTasks, exportPayments, exportFullBackup,
  type ExportResult,
} from '@/lib/data-export'
import { rateLimit, auditLog } from '@/lib/core'
import { errorResponse } from '@/lib/rbac'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const type = searchParams.get('type') || 'students'
    const format = (searchParams.get('format') || 'csv') as 'csv' | 'json'
    const from = searchParams.get('from')
    const to = searchParams.get('to')

    const rl = rateLimit(`export:${type}`, 10, 60_000)
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Too many exports' }, { status: 429 })
    }

    let result: ExportResult
    switch (type) {
      case 'students': result = await exportStudents(format); break
      case 'sessions': result = await exportSessions(format, from ? new Date(from) : undefined, to ? new Date(to) : undefined); break
      case 'tasks': result = await exportTasks(format); break
      case 'payments': result = await exportPayments(format); break
      case 'full': result = await exportFullBackup(); break
      default:
        return NextResponse.json({ error: 'type invalid (students|sessions|tasks|payments|full)' }, { status: 400 })
    }

    await auditLog({ action: 'export', entity: type, detail: `${format} - ${result.rowCount} rows` })

    return new NextResponse(result.content, {
      headers: {
        'Content-Type': result.mimeType,
        'Content-Disposition': `attachment; filename="${result.filename}"`,
        'X-Row-Count': String(result.rowCount),
      },
    })
  } catch (e) {
    return errorResponse(e, { scope: 'GET /api/system/export' })
  }
}
