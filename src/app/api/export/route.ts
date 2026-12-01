import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { faDigits, formatJalali, getJalaliParts } from '@/lib/jalali'

function csvEscape(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value)
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))]
  // BOM برای نمایش درست فارسی در اکسل
  return '\uFEFF' + lines.join('\r\n')
}

/** هدر دانلود با نام فارسی (RFC 5987) + نام لاتین جایگزین */
function attachmentHeader(persianName: string, asciiName: string): string {
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(persianName)}`
}

function latinStamp(): string {
  const { jy, jm, jd } = getJalaliParts(new Date())
  return `${jy}-${String(jm).padStart(2, '0')}-${String(jd).padStart(2, '0')}`
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const format = searchParams.get('format') || 'json'
    const stamp = latinStamp()
    const faStamp = formatJalali(new Date()).replace(/\//g, '-')

    if (format === 'sessions-csv') {
      const sessions = await db.session.findMany({ include: { student: true }, orderBy: { date: 'desc' } })
      const csv = toCsv(
        ['تاریخ', 'شاگرد', 'مدت (دقیقه)', 'موارد تدریس‌شده', 'یادداشت'],
        sessions.map((s) => [
          formatJalali(s.date),
          s.student.name,
          faDigits(s.durationMin),
          s.topics,
          s.notes || '',
        ])
      )
      return new NextResponse(csv, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': attachmentHeader(`جلسات-${faStamp}.csv`, `sessions-${stamp}.csv`),
        },
      })
    }

    if (format === 'tasks-csv') {
      const tasks = await db.task.findMany({ include: { student: true, items: true, submission: true }, orderBy: { createdAt: 'desc' } })
      const statusLabels: Record<string, string> = {
        pending: 'در انتظار تحویل',
        submitted: 'تحویل داده',
        checked: 'بررسی شد',
      }
      const csv = toCsv(
        ['تاریخ ثبت', 'شاگرد', 'عنوان', 'مهلت', 'وضعیت', 'موارد چک‌لیست', 'انجام‌شده', 'لینک درایو', 'کیفیت', 'بازخورد'],
        tasks.map((t) => [
          formatJalali(t.createdAt),
          t.student.name,
          t.title,
          t.dueDate ? formatJalali(t.dueDate) : '',
          statusLabels[t.status] || t.status,
          t.items.map((i) => i.text).join(' | '),
          faDigits(`${t.items.filter((i) => i.done).length}/${t.items.length}`),
          t.submission?.driveLink || '',
          t.submission?.quality ? faDigits(t.submission.quality) : '',
          t.submission?.feedback || '',
        ])
      )
      return new NextResponse(csv, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': attachmentHeader(`تکالیف-${faStamp}.csv`, `tasks-${stamp}.csv`),
        },
      })
    }

    // JSON کامل
    const [students, sessions, tasks] = await Promise.all([
      db.student.findMany({ include: { sessions: true } }),
      db.session.findMany(),
      db.task.findMany({ include: { items: true, submission: true } }),
    ])
    const backup = {
      exportedAt: new Date().toISOString(),
      version: 1,
      students: students.map((s) => ({ ...s, token: undefined })),
      sessions,
      tasks,
    }
    return new NextResponse(JSON.stringify(backup, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': attachmentHeader(`پشتیبان-دفتر-کلاس-${faStamp}.json`, `backup-${stamp}.json`),
      },
    })
  } catch (e) {
    console.error('GET /api/export error', e)
    return NextResponse.json({ error: 'خروجی گرفتن ناموفق بود' }, { status: 500 })
  }
}
