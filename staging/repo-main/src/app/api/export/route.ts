import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { teacherOnly, teacherContext } from '@/lib/rbac'
import { faDigits, formatJalali, getJalaliParts } from '@/lib/jalali'

/** خروجی اکسل چند-برگی (xlsx) — شاگردها، جلسات، تکالیف و تحویل‌ها */
async function buildXlsx(scope: Record<string, unknown> = {}, relScope: Record<string, unknown> = {}): Promise<Buffer> {
  // exceljs با createRequire لود می‌شود تا با خروجی standalone سازگار بماند
  const { createRequire } = await import('node:module')
  const require_ = createRequire(import.meta.url)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ExcelJS = require_('exceljs') as any
  const wb = new ExcelJS.Workbook()
  wb.creator = 'دفتر کلاس'

  const [students, sessions, tasks] = await Promise.all([
    db.student.findMany({ where: scope, include: { sessions: { where: { status: { in: ['held', 'makeup'] } } } }, orderBy: { createdAt: 'asc' } }),
    db.session.findMany({ where: relScope, include: { student: true }, orderBy: { date: 'desc' } }),
    db.task.findMany({ where: relScope, include: { student: true, items: true, submission: true }, orderBy: { createdAt: 'desc' } }),
  ])

  const statusLabels: Record<string, string> = {
    pending: 'در انتظار تحویل',
    submitted: 'تحویل داده',
    checked: 'بررسی شد',
  }

  const thin = { style: 'thin' as const, color: { argb: 'FFE7E1D8' } }
  const headerFill = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFAF6F0' } }

  const styleSheet = (ws: any) => {
    ws.views = [{ rightToLeft: true }]
    const headerRow = ws.getRow(1)
    headerRow.font = { bold: true, color: { argb: 'FF7C2D12' } }
    headerRow.eachCell((cell: any) => {
      cell.fill = headerFill
      cell.border = { top: thin, left: thin, bottom: thin, right: thin }
    })
    ws.columns.forEach((col: any) => {
      let max = 12
      col.eachCell?.({ includeEmpty: false }, (cell: any) => {
        max = Math.max(max, String(cell.value ?? '').length + 4)
      })
      col.width = Math.min(48, max)
    })
  }

  // ——— برگ ۱: شاگردها ———
  const ws1 = wb.addWorksheet('شاگردها')
  ws1.addRow(['نام', 'ایمیل', 'سطح', 'وضعیت', 'جلسات', 'ساعت کلاس', 'تکالیف', 'تحویل‌شده', 'میانگین نمره', 'هدف ماهانه (دقیقه)', 'تاریخ عضویت', 'یادداشت'])
  for (const s of students) {
    const sTasks = tasks.filter((t) => t.studentId === s.id)
    const submitted = sTasks.filter((t) => t.submission)
    const qualities = submitted.map((t) => t.submission!.quality).filter((q): q is number => typeof q === 'number' && q > 0)
    ws1.addRow([
      s.name,
      s.email || '',
      s.level || '',
      s.status === 'active' ? 'فعال' : s.status === 'paused' ? 'معلق' : 'تمام‌شده',
      s.sessions.length,
      Math.round((s.sessions.reduce((sum, x) => sum + x.durationMin, 0) / 60) * 10) / 10,
      sTasks.length,
      submitted.length,
      qualities.length ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10 : '',
      s.monthlyGoalMinutes ?? '',
      formatJalali(s.createdAt),
      s.notes || '',
    ])
  }
  styleSheet(ws1)

  // ——— برگ ۲: جلسات ———
  const ws2 = wb.addWorksheet('جلسات')
  ws2.addRow(['تاریخ', 'شاگرد', 'مدت (دقیقه)', 'موارد تدریس‌شده', 'وضعیت', 'یادداشت'])
  const sessionStatus: Record<string, string> = { held: 'برگزار شد', canceled: 'لغو', makeup: 'جبرانی' }
  for (const s of sessions) {
    ws2.addRow([
      formatJalali(s.date),
      s.student.name,
      s.durationMin,
      s.topics,
      sessionStatus[s.status] || s.status,
      s.notes || '',
    ])
  }
  styleSheet(ws2)

  // ——— برگ ۳: تکالیف ———
  const ws3 = wb.addWorksheet('تکالیف')
  ws3.addRow(['تاریخ ثبت', 'شاگرد', 'عنوان', 'مهلت', 'وضعیت', 'موارد چک‌لیست', 'انجام‌شده', 'لینک درایو', 'کیفیت', 'بازخورد', 'تاریخ تحویل'])
  for (const t of tasks) {
    ws3.addRow([
      formatJalali(t.createdAt),
      t.student.name,
      t.title,
      t.dueDate ? formatJalali(t.dueDate) : '',
      statusLabels[t.status] || t.status,
      t.items.map((i) => i.text).join(' | '),
      `${t.items.filter((i) => i.done).length}/${t.items.length}`,
      t.submission?.driveLink || '',
      t.submission?.quality ?? '',
      t.submission?.feedback || '',
      t.submission ? formatJalali(t.submission.submittedAt) : '',
    ])
  }
  styleSheet(ws3)

  // ——— برگ ۴: تحویل‌ها ———
  const ws4 = wb.addWorksheet('تحویل‌ها')
  ws4.addRow(['شاگرد', 'تکلیف', 'تاریخ تحویل', 'به‌موقع؟', 'نمره', 'زمان تمرین (دقیقه)', 'یادداشت شاگرد', 'بازخورد استاد', 'فایل', 'صدا'])
  for (const t of tasks) {
    const sub = t.submission
    if (!sub) continue
    const onTime = t.dueDate ? (sub.submittedAt <= t.dueDate ? 'بله' : 'خیر') : ''
    ws4.addRow([
      t.student.name,
      t.title,
      formatJalali(sub.submittedAt),
      onTime,
      sub.quality ?? '',
      sub.practiceSeconds ? Math.round(sub.practiceSeconds / 60) : '',
      sub.note || '',
      sub.feedback || '',
      sub.fileName || '',
      sub.audioName || '',
    ])
  }
  styleSheet(ws4)

  const out = await wb.xlsx.writeBuffer()
  return Buffer.from(out)
}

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
  // دور ۱۲ — دروازهٔ ورود: دامپ کامل داده بدون استادِ واردشده نرود
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const { searchParams } = new URL(request.url)
    const format = searchParams.get('format') || 'json'
    const stamp = latinStamp()
    const faStamp = formatJalali(new Date()).replace(/\//g, '-')
    // مرحلهٔ ۱۰ ممیزی (P1) — خروجی/اکسل فقط دادهٔ خودِ استاد (owner همه)؛
    // قبلاً همهٔ findManyها بدون where بودند → استادِ معمولی دادهٔ همهٔ اساتید را می‌گرفت.
    const teacher = await teacherContext(request)
    const mine = teacher.role === 'owner' ? {} : { teacherId: teacher.id }
    // Session/Task ستونِ teacherId ندارند — دامنه از رابطهٔ student
    const mineRel = teacher.role === 'owner' ? {} : { student: { teacherId: teacher.id } }

    // خروجی اکسل کامل (۴ برگ)
    if (format === 'xlsx') {
      const buf = await buildXlsx(mine, mineRel)
      return new NextResponse(new Uint8Array(buf), {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': attachmentHeader(`دفتر-کلاس-${faStamp}.xlsx`, `daftar-kelas-${stamp}.xlsx`),
        },
      })
    }

    if (format === 'sessions-csv') {
      const sessions = await db.session.findMany({ where: mineRel, include: { student: true }, orderBy: { date: 'desc' } })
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
      const tasks = await db.task.findMany({ where: mineRel, include: { student: true, items: true, submission: true }, orderBy: { createdAt: 'desc' } })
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
      db.student.findMany({ where: mine, include: { sessions: true } }),
      db.session.findMany({ where: mineRel }),
      db.task.findMany({ where: mineRel, include: { items: true, submission: true } }),
    ])
    const backup = {
      exportedAt: new Date().toISOString(),
      version: 1,
      // مرحلهٔ ۱۰: parentToken هم مثل token حذف شد (نشتی دومِ ممیزی)
      students: students.map((s) => ({ ...s, token: undefined, parentToken: undefined })),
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
