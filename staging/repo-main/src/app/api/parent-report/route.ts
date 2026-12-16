import { db, schemaReady } from '@/lib/db'
import { getTeacherName } from '@/lib/settings'
import { persianMonthStart, getJalaliParts, formatJalali, faDigits } from '@/lib/jalali'
import { computeGamify } from '@/lib/gamify'
import { verifyFamilyPublicId } from '@/lib/family'

/**
 * گزارش ماهانهٔ چاپی والدین — HTML آمادهٔ چاپ / ذخیرهٔ PDF.
 * GET /api/parent-report?p=<parentToken>   → یک فرزند
 * GET /api/parent-report?f=<familyKey>     → کل خانواده
 * مرورگر → Ctrl+P → «ذخیره به‌عنوان PDF»
 */

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

interface ChildReport {
  name: string
  level: string | null
  sessionsHeld: number
  hours: number
  tasksThisMonth: number
  submittedThisMonth: number
  onTimeRate: number | null
  avgQuality: number | null
  points: number
  streakDays: number
  monthTasks: { title: string; status: string; quality: number | null; due: string; submitted: string }[]
}

async function buildChildReport(studentId: string, monthStart: Date): Promise<ChildReport | null> {
  // فقط فیلدهای لازم برای گزارش چاپی — نه کل رکوردها
  const student = await db.student.findUnique({
    where: { id: studentId },
    select: {
      name: true,
      level: true,
      sessions: {
        where: { status: { in: ['held', 'makeup'] } },
        select: { date: true, durationMin: true },
      },
      tasks: {
        select: {
          title: true,
          status: true,
          createdAt: true,
          dueDate: true,
          submission: { select: { quality: true, submittedAt: true } },
        },
      },
    },
  })
  if (!student) return null

  const monthTasks = student.tasks.filter((t) => t.createdAt >= monthStart)
  const submitted = monthTasks.filter((t) => t.submission)
  const onTime = submitted.filter(
    (t) => t.dueDate && t.submission!.submittedAt <= t.dueDate
  )
  const qualities = submitted
    .map((t) => t.submission!.quality)
    .filter((q): q is number => typeof q === 'number' && q > 0)

  const gamify = computeGamify(
    student.tasks.map((t) => ({
      status: t.status,
      dueDate: t.dueDate?.toISOString() ?? null,
      submission: t.submission
        ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality }
        : null,
    }))
  )

  const statusLabel: Record<string, string> = {
    pending: 'در انتظار',
    submitted: 'تحویل داده',
    checked: 'بررسی شد',
  }

  return {
    name: student.name,
    level: student.level,
    sessionsHeld: student.sessions.filter((s) => s.date >= monthStart).length,
    hours:
      Math.round(
        (student.sessions.filter((s) => s.date >= monthStart).reduce((sum, s) => sum + s.durationMin, 0) / 60) * 10
      ) / 10,
    tasksThisMonth: monthTasks.length,
    submittedThisMonth: submitted.length,
    onTimeRate: submitted.length ? Math.round((onTime.length / submitted.length) * 100) : null,
    avgQuality: qualities.length
      ? Math.round((qualities.reduce((a, b) => a + b, 0) / qualities.length) * 10) / 10
      : null,
    points: gamify.points,
    streakDays: gamify.streakDays,
    monthTasks: monthTasks.slice(0, 25).map((t) => ({
      title: t.title,
      status: statusLabel[t.status] || t.status,
      quality: t.submission?.quality ?? null,
      due: t.dueDate ? formatJalali(t.dueDate) : '—',
      submitted: t.submission ? formatJalali(t.submission.submittedAt) : '—',
    })),
  }
}

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const pToken = searchParams.get('p') || ''
    const familyKey = searchParams.get('f') || ''
    if (!pToken && !familyKey) return new Response('لینک نامعتبر است', { status: 400, headers: { 'Cache-Control': 'no-store' } })

    const teacherName = await getTeacherName()
    const monthStart = persianMonthStart(new Date())
    const { jy, jm } = getJalaliParts(new Date())
    const monthNames = [
      'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
      'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند',
    ]
    const monthTitle = `${monthNames[jm - 1]} ${jy}`

    let ids: string[] = []
    if (familyKey) {
      // دور ۱۴ — کلید خام قابل حدس بود؛ فقط شناسهٔ مُهرخوردهٔ HMAC معتبر است
      const label = await verifyFamilyPublicId(familyKey)
      if (!label) return new Response('لینک پیدا نشد', { status: 404, headers: { 'Cache-Control': 'no-store' } })
      const rows = await db.student.findMany({
        where: { familyKey: label, archived: false },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      })
      ids = rows.map((r) => r.id)
    } else {
      const s = await db.student.findUnique({ where: { parentToken: pToken }, select: { id: true } })
      ids = s ? [s.id] : []
    }
    const children = (await Promise.all(ids.map((id) => buildChildReport(id, monthStart)))).filter(
      (c): c is ChildReport => c !== null
    )
    if (children.length === 0) return new Response('لینک پیدا نشد', { status: 404, headers: { 'Cache-Control': 'no-store' } })

    const childCards = children
      .map(
        (c) => `
      <section class="card">
        <h2>${esc(c.name)}${c.level ? ` <span class="lvl">سطح ${esc(c.level)}</span>` : ''}</h2>
        <div class="grid">
          <div><b>${faDigits(c.sessionsHeld)}</b><span>جلسهٔ این ماه</span></div>
          <div><b>${faDigits(c.hours)}</b><span>ساعت کلاس</span></div>
          <div><b>${faDigits(c.submittedThisMonth)}/${faDigits(c.tasksThisMonth)}</b><span>تکلیف تحویل</span></div>
          <div><b>${c.onTimeRate !== null ? `${faDigits(c.onTimeRate)}٪` : '—'}</b><span>به‌موقع</span></div>
          <div><b>${c.avgQuality !== null ? `${faDigits(c.avgQuality)}/۵` : '—'}</b><span>میانگین نمره</span></div>
          <div><b>${faDigits(c.points)}</b><span>امتیاز کل</span></div>
        </div>
        <p class="streak">زنجیرهٔ تمرین: ${faDigits(c.streakDays)} روز پیوسته</p>
        ${
          c.monthTasks.length
            ? `<table>
              <thead><tr><th>تکلیف</th><th>مهلت</th><th>تحویل</th><th>وضعیت</th><th>نمره</th></tr></thead>
              <tbody>
                ${c.monthTasks
                  .map(
                    (t) =>
                      `<tr><td>${esc(t.title)}</td><td>${t.due}</td><td>${t.submitted}</td><td>${esc(t.status)}</td><td>${
                        t.quality ? `${faDigits(t.quality)}/۵` : '—'
                      }</td></tr>`
                  )
                  .join('')}
              </tbody>
            </table>`
            : '<p class="empty">در این ماه تکلیفی ثبت نشده است</p>'
        }
      </section>`
      )
      .join('')

    const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>گزارش ماهانه — ${esc(monthTitle)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Vazirmatn, sans-serif;
    background: #faf6f0; color: #1c1917; padding: 24px; line-height: 1.9; }
  .wrap { max-width: 720px; margin: 0 auto; }
  header.page { text-align: center; padding: 28px 16px; border-radius: 20px;
    background: linear-gradient(135deg, #b3542e, #8a3d1f); color: #fff; margin-bottom: 20px; }
  header.page h1 { font-size: 20px; margin-bottom: 4px; }
  header.page p { font-size: 13px; opacity: .9; }
  .card { background: #fff; border: 1px solid #e7e1d8; border-radius: 16px;
    padding: 20px; margin-bottom: 18px; box-shadow: 0 1px 3px rgba(0,0,0,.04); }
  .card h2 { font-size: 16px; margin-bottom: 12px; color: #7c2d12; }
  .lvl { font-size: 12px; font-weight: 400; color: #9a6a55; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 10px; }
  .grid div { background: #faf6f0; border-radius: 10px; padding: 8px 6px; text-align: center; }
  .grid b { display: block; font-size: 15px; }
  .grid span { font-size: 11px; color: #8a7a6d; }
  .streak { font-size: 12px; color: #b45309; background: #fef3c7; display: inline-block;
    padding: 3px 12px; border-radius: 99px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 12px; }
  th { background: #faf6f0; color: #7c2d12; font-weight: 600; }
  th, td { border: 1px solid #eee5da; padding: 6px 8px; text-align: right; }
  tr:nth-child(even) td { background: #fdfbf7; }
  .empty { font-size: 12px; color: #a8a29e; text-align: center; padding: 14px; }
  .print-bar { text-align: center; margin: 6px 0 18px; }
  .print-bar button { font: inherit; font-size: 14px; background: #b3542e; color: #fff; border: 0;
    border-radius: 12px; padding: 10px 26px; cursor: pointer; }
  footer { text-align: center; font-size: 11px; color: #a8a29e; padding: 14px; }
  @media print {
    body { background: #fff; padding: 0; }
    .print-bar { display: none; }
    .card { break-inside: avoid; box-shadow: none; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header class="page">
    <h1>گزارش کلاس اسپانیایی — ${esc(monthTitle)}</h1>
    <p>استاد ${esc(teacherName)} · تاریخ گزارش: ${formatJalali(new Date())}</p>
  </header>
  <div class="print-bar"><button onclick="window.print()">چاپ / ذخیرهٔ PDF</button></div>
  ${childCards}
  <footer>این گزارش به‌صورت خودکار از دفتر کلاس ساخته شده است.</footer>
</div>
</body>
</html>`

    return new Response(html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  } catch (e) {
    console.error('GET /api/parent-report error', e)
    return new Response('خطا در ساخت گزارش', { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
}
