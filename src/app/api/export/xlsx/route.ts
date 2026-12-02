import { NextResponse } from 'next/server'
import ExcelJS from 'exceljs'
import { db } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'
import { formatJalali } from '@/lib/jalali'
import { SESSION_STATUS_LABELS, STATUS_LABELS } from '@/lib/types'

/** خروجی اکسل کل داده‌ها — شاگردها، جلسات، تکالیف و تحویلی‌ها */

function wsRtl(ws: ExcelJS.Worksheet) {
  ws.views = [{ rightToLeft: true }]
  ws.columns.forEach((c) => (c.width = 22))
}

export async function GET() {
  try {
    const [students, sessions, tasks, teacherName] = await Promise.all([
      db.student.findMany({ where: { archived: false }, orderBy: { createdAt: 'asc' } }),
      db.session.findMany({ orderBy: { date: 'desc' }, include: { student: true } }),
      db.task.findMany({
        orderBy: { createdAt: 'desc' },
        include: { student: true, items: { orderBy: { order: 'asc' } }, submission: true },
      }),
      getTeacherName(),
    ])

    const wb = new ExcelJS.Workbook()
    wb.creator = `دفتر کلاس — ${teacherName}`
    wb.created = new Date()

    // ——— شاگردها ———
    const wsS = wb.addWorksheet('شاگردها')
    wsS.columns = [
      { header: 'نام', key: 'name', width: 24 },
      { header: 'ایمیل', key: 'email', width: 28 },
      { header: 'سطح', key: 'level', width: 16 },
      { header: 'تاریخ ثبت', key: 'createdAt', width: 16 },
      { header: 'تلگرام', key: 'telegram', width: 12 },
      { header: 'یادداشت', key: 'notes', width: 40 },
    ]
    students.forEach((s) => {
      wsS.addRow({
        name: s.name,
        email: s.email || '',
        level: s.level || '',
        createdAt: formatJalali(s.createdAt),
        telegram: s.telegramChatId ? 'وصل است' : '',
        notes: s.notes || '',
      })
    })
    wsRtl(wsS)

    // ——— جلسات ———
    const wsN = wb.addWorksheet('جلسات')
    wsN.columns = [
      { header: 'شاگرد', key: 'student', width: 24 },
      { header: 'تاریخ', key: 'date', width: 16 },
      { header: 'مدت (دقیقه)', key: 'duration', width: 14 },
      { header: 'وضعیت', key: 'status', width: 12 },
      { header: 'موارد تدریس‌شده', key: 'topics', width: 50 },
      { header: 'یادداشت', key: 'notes', width: 40 },
    ]
    sessions.forEach((s) => {
      wsN.addRow({
        student: s.student.name,
        date: formatJalali(s.date),
        duration: s.durationMin,
        status: SESSION_STATUS_LABELS[s.status] || s.status,
        topics: s.topics,
        notes: s.notes || '',
      })
    })
    wsRtl(wsN)

    // ——— تکالیف ———
    const wsT = wb.addWorksheet('تکالیف')
    wsT.columns = [
      { header: 'شاگرد', key: 'student', width: 24 },
      { header: 'عنوان', key: 'title', width: 36 },
      { header: 'مهلت', key: 'due', width: 16 },
      { header: 'وضعیت', key: 'status', width: 14 },
      { header: 'تکرار هفتگی', key: 'recurring', width: 14 },
      { header: 'تعداد موارد', key: 'items', width: 12 },
      { header: 'موارد انجام‌شده', key: 'done', width: 16 },
      { header: 'نمره (از ۵)', key: 'quality', width: 12 },
      { header: 'بازخورد', key: 'feedback', width: 40 },
      { header: 'تاریخ تحویل', key: 'submittedAt', width: 16 },
    ]
    tasks.forEach((t) => {
      wsT.addRow({
        student: t.student.name,
        title: t.title,
        due: t.dueDate ? formatJalali(t.dueDate) : '',
        status: STATUS_LABELS[t.status as keyof typeof STATUS_LABELS] || t.status,
        recurring: t.recurring ? 'هفتگی' : '',
        items: t.items.length,
        done: t.items.filter((i) => i.done).length,
        quality: t.submission?.quality ?? '',
        feedback: t.submission?.feedback ?? '',
        submittedAt: t.submission ? formatJalali(t.submission.submittedAt) : '',
      })
    })
    wsRtl(wsT)

    // ——— تحویلی‌ها ———
    const wsU = wb.addWorksheet('تحویلی‌ها')
    wsU.columns = [
      { header: 'شاگرد', key: 'student', width: 24 },
      { header: 'عنوان تکلیف', key: 'title', width: 36 },
      { header: 'لینک درایو', key: 'drive', width: 40 },
      { header: 'پیام شاگرد', key: 'note', width: 40 },
      { header: 'فایل', key: 'file', width: 24 },
      { header: 'صدا', key: 'audio', width: 12 },
      { header: 'نمره (از ۵)', key: 'quality', width: 12 },
      { header: 'تاریخ تحویل', key: 'submittedAt', width: 16 },
    ]
    tasks.forEach((t) => {
      const s = t.submission
      if (!s) return
      wsU.addRow({
        student: t.student.name,
        title: t.title,
        drive: s.driveLink || '',
        note: s.note || '',
        file: s.fileName || '',
        audio: s.audioPath ? 'دارد' : '',
        quality: s.quality ?? '',
        submittedAt: formatJalali(s.submittedAt),
      })
    })
    wsRtl(wsU)

    // ——— خلاصه ———
    const wsX = wb.addWorksheet('خلاصه')
    const heldMin = sessions.filter((s) => s.status !== 'canceled').reduce((a, s) => a + s.durationMin, 0)
    wsX.columns = [
      { header: 'شاخص', key: 'k', width: 28 },
      { header: 'مقدار', key: 'v', width: 18 },
    ]
    wsX.addRow({ k: 'استاد', v: teacherName })
    wsX.addRow({ k: 'تعداد شاگردها', v: students.length })
    wsX.addRow({ k: 'تعداد جلسات', v: sessions.length })
    wsX.addRow({ k: 'جلسات لغوشده', v: sessions.filter((s) => s.status === 'canceled').length })
    wsX.addRow({ k: 'مجموع ساعت تدریس', v: Math.round((heldMin / 60) * 10) / 10 })
    wsX.addRow({ k: 'تعداد تکالیف', v: tasks.length })
    wsX.addRow({ k: 'تحویل‌شده', v: tasks.filter((t) => t.status !== 'pending').length })
    wsX.addRow({ k: 'تاریخ خروجی', v: formatJalali(new Date()) })
    wsRtl(wsX)

    const buffer = await wb.xlsx.writeBuffer()
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('دفتر-کلاس.xlsx')}`,
      },
    })
  } catch (e) {
    console.error('GET /api/export/xlsx error', e)
    return NextResponse.json({ error: 'ساخت فایل اکسل ناموفق بود' }, { status: 500 })
  }
}
