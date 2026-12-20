import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { verifyFamilyPublicId } from '@/lib/family'
import { currentTeacher } from '@/lib/teachers'
import { errorResponse } from '@/lib/rbac'
import { getTeacherName } from '@/lib/settings'
import { formatJalaliLong, formatJalali, faDigits } from '@/lib/jalali'
import { GRADE_KIND_LABELS } from '@/lib/exams'

/**
 * فاز ۲ — کارنامهٔ آموزشی چاپی:
 *  GET ?s=token            → کارنامهٔ خود شاگرد (از پنل شخصی)
 *  GET ?studentId=...      → کارنامه از پنل استاد (نیاز به ورود)
 *  GET ?p=parentToken      → کارنامهٔ فرزند (پنل والدین)
 */

const KIND_LABELS: Record<string, string> = GRADE_KIND_LABELS

export async function GET(request: Request) {
  try {
    await schemaReady
    const { searchParams } = new URL(request.url)
    const token = searchParams.get('s') || ''
    const parentToken = searchParams.get('p') || ''
    // دور ۲۲: حالت خانواده (?f=familyKey) — کارنامهٔ اولین فرزندِ خانواده
    const familyKey = searchParams.get('f') || ''
    const studentId = searchParams.get('studentId') || ''

    let student = null as Awaited<ReturnType<typeof db.student.findUnique>> | null
    if (token) {
      student = await db.student.findUnique({ where: { token } })
    } else if (parentToken) {
      student = await db.student.findFirst({ where: { parentToken } })
    } else if (familyKey) {
      // مرحلهٔ ۱۲ ممیزی (P1): برچسب خامِ قابل حدس دیگر پذیرفته نمی‌شود —
      // مثل parent-report/student-finance فقط با مُهر HMAC معتبر (fail-closed).
      const label = await verifyFamilyPublicId(familyKey)
      if (!label) return NextResponse.json({ error: 'لینک خانواده معتبر نیست' }, { status: 404 })
      student = await db.student.findFirst({ where: { familyKey: label }, orderBy: { createdAt: 'asc' } })
    } else if (studentId) {
      const teacher = await currentTeacher(request)
      // دور ۶۶ (مرحلهٔ ۲۴) — 401 استاندارد: همان پیام/شکلِ teacherOnly در rbac
      if (!teacher) return NextResponse.json({ error: 'برای این کار باید وارد شوی', loginRequired: true }, { status: 401 })
      student = await db.student.findUnique({ where: { id: studentId } })
      if (student && student.teacherId && student.teacherId !== teacher.id) student = null
    }
    if (!student) return NextResponse.json({ error: 'کارنامه پیدا نشد' }, { status: 404 })

    // بازهٔ کارنامه: ۳ ماه اخیر (پیش‌فرض)
    const from = new Date(Date.now() - 90 * 24 * 3600 * 1000)
    const [sessions, tasks, grades, teacherName, analysisRaw] = await Promise.all([
      db.session.findMany({
        where: { studentId: student.id, date: { gte: from } },
        orderBy: { date: 'desc' },
      }),
      db.task.findMany({
        where: { studentId: student.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: { submission: true },
      }),
      db.gradeEntry.findMany({ where: { studentId: student.id }, orderBy: { at: 'desc' }, take: 30 }),
      getTeacherName(),
      Promise.resolve(student.analysis),
    ])

    const held = sessions.filter((s) => s.status !== 'canceled')
    const totalMin = held.reduce((a, s) => a + s.durationMin, 0)
    const submitted = tasks.filter((t) => t.status !== 'pending')
    const onTime = submitted.filter((t) => t.dueDate && t.submission && t.submission.submittedAt <= t.dueDate).length
    const practiceMin = Math.round(
      submitted.reduce((a, t) => a + (t.submission?.practiceSeconds ?? 0), 0) / 60
    )
    const qualities = submitted.map((t) => t.submission?.quality).filter((q): q is number => typeof q === 'number')
    const avgQuality = qualities.length ? (qualities.reduce((a, b) => a + b, 0) / qualities.length).toFixed(1) : null

    // میانگین نمرات به تفکیک نوع
    // دور ۳۱ (مرحلهٔ ۲۶ ممیزی) — گارد maxScore<=0/نامعتبر: قبلاً تقسیم بر صفر
    // NaN می‌ساخت که هم در میانگین پخش می‌شد هم در HTML به‌صورت «NaN از ۲۰»
    // به کارنامهٔ والدین می‌رسید.
    const norm20 = (score: number, maxScore: number): number | null => {
      const s = Number(score)
      const m = Number(maxScore)
      if (!Number.isFinite(s) || !Number.isFinite(m) || m <= 0) return null
      return (s / m) * 20
    }
    const byKind = new Map<string, { sum: number; count: number }>()
    for (const g of grades) {
      const n = norm20(g.score, g.maxScore)
      if (n === null) continue
      const k = byKind.get(g.kind) || { sum: 0, count: 0 }
      k.sum += n
      k.count++
      byKind.set(g.kind, k)
    }
    const kindRows = [...byKind.entries()].map(([kind, v]) => ({
      kind,
      label: KIND_LABELS[kind] || kind,
      avg: (v.sum / v.count).toFixed(1),
    }))
    const overallAvg = kindRows.length
      ? (kindRows.reduce((a, r) => a + Number(r.avg), 0) / kindRows.length).toFixed(1)
      : null

    let analysis: { strengths?: string[]; weaknesses?: string[]; recommendations?: string[] } | null = null
    try {
      analysis = analysisRaw ? JSON.parse(analysisRaw) : null
    } catch {
      analysis = null
    }

    const gradeRows = grades
      .slice(0, 12)
      .map((g) => {
        // دور ۳۱ — همان گارد NaN برای ردیف‌های جدول
        const n = norm20(g.score, g.maxScore)
        const cell = n === null ? '<b>—</b>' : `<b>${faDigits(n.toFixed(1))}</b>`
        return `<tr><td>${escapeHtml(g.title)}</td><td>${KIND_LABELS[g.kind] || g.kind}</td><td class="c">${cell} از ۲۰</td><td class="c">${formatJalali(g.at)}</td></tr>`
      })
      .join('')

    const sessionRows = held
      .slice(0, 10)
      .map(
        (s) =>
          `<tr><td>${formatJalali(s.date)}</td><td>${escapeHtml(s.topics)}</td><td class="c">${faDigits(s.durationMin)} دقیقه</td><td class="c">${s.status === 'makeup' ? 'جبرانی' : 'برگزار'}</td></tr>`
      )
      .join('')

    const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>کارنامهٔ ${escapeHtml(student.name)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Vazirmatn, 'Segoe UI', Tahoma, sans-serif; background: #f1f5f9; padding: 24px; color: #0f172a; }
  .sheet { max-width: 760px; margin: 0 auto; background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 40px rgba(2,6,23,.08); }
  .head { background: linear-gradient(135deg, #0f172a, #334155); color: #fff; padding: 26px 32px; }
  .head h1 { font-size: 20px; margin-bottom: 6px; }
  .head p { font-size: 13px; opacity: .8; }
  .body { padding: 28px 32px; }
  h2 { font-size: 15px; margin: 22px 0 10px; color: #1e293b; display: flex; align-items: center; gap: 8px; }
  h2::before { content: ''; width: 4px; height: 18px; background: #f97316; border-radius: 2px; display: inline-block; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
  .stat { border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; text-align: center; }
  .stat .n { font-size: 20px; font-weight: 800; color: #1e293b; }
  .stat .l { font-size: 11.5px; color: #64748b; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { background: #f8fafc; color: #475569; font-weight: 600; font-size: 12px; }
  th, td { padding: 9px 10px; border-bottom: 1px solid #f1f5f9; text-align: right; }
  .c { text-align: center; }
  .avg { display: flex; align-items: center; justify-content: space-between; background: #fff7ed; border: 1px solid #fed7aa; border-radius: 14px; padding: 16px 20px; margin-top: 14px; }
  .avg .n { font-size: 28px; font-weight: 800; color: #c2410c; }
  .list { font-size: 13.5px; line-height: 2.1; padding-right: 18px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
  .foot { border-top: 1px dashed #cbd5e1; margin-top: 26px; padding: 20px 32px 26px; display: flex; justify-content: space-between; align-items: flex-end; font-size: 12px; color: #64748b; }
  .sign { border-top: 1px solid #94a3b8; padding-top: 6px; width: 140px; text-align: center; }
  @media print { body { background: #fff; padding: 0; } .sheet { box-shadow: none; border-radius: 0; } .noprint { display: none; } }
  @media (max-width: 640px) { .two { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="sheet">
  <div class="head">
    <h1>کارنامهٔ آموزشی زبان اسپانیایی</h1>
    <p>${escapeHtml(student.name)} — استاد ${escapeHtml(teacherName)} — ${formatJalaliLong(new Date())}</p>
  </div>
  <div class="body">
    <div class="stats">
      <div class="stat"><div class="n">${faDigits(held.length)}</div><div class="l">جلسهٔ برگزارشده (۳ ماه)</div></div>
      <div class="stat"><div class="n">${faDigits(Math.round(totalMin / 60))}</div><div class="l">ساعت کلاس</div></div>
      <div class="stat"><div class="n">${faDigits(submitted.length)}</div><div class="l">تکلیف تحویلشده</div></div>
      <div class="stat"><div class="n">${faDigits(practiceMin)}</div><div class="l">دقیقهٔ تمرین شخصی</div></div>
    </div>

    <div class="avg">
      <div><b>میانگین کل نمرات</b><div style="font-size:12px;color:#9a3412;margin-top:4px;">از ۲۰ — ${kindRows.map((r) => `${r.label}: ${faDigits(r.avg)}`).join(' • ') || 'هنوز نمره‌ای ثبت نشده'}</div></div>
      <div class="n">${overallAvg ? faDigits(overallAvg) : '—'}</div>
    </div>

    <h2>نمرات اخیر</h2>
    ${gradeRows ? `<table><tr><th>عنوان</th><th>نوع</th><th>نمره</th><th>تاریخ</th></tr>${gradeRows}</table>` : '<p style="font-size:13px;color:#94a3b8;">هنوز نمره‌ای ثبت نشده است.</p>'}

    <h2>جلسات دورهٔ اخیر</h2>
    ${sessionRows ? `<table><tr><th>تاریخ</th><th>موضوعات</th><th>مدت</th><th>وضعیت</th></tr>${sessionRows}</table>` : '<p style="font-size:13px;color:#94a3b8;">جلسه‌ای در بازهٔ کارنامه نیست.</p>'}

    ${
      analysis
        ? `<h2>نقاط قوت و قابل بهبود (تحلیل هوشمند)</h2>
    <div class="two">
      <div><b style="font-size:13px;color:#15803d;">نقاط قوت</b><ul class="list">${(analysis.strengths || []).map((s) => `<li>${escapeHtml(s)}</li>`).join('') || '<li>—</li>'}</ul></div>
      <div><b style="font-size:13px;color:#b91c1c;">قابل بهبود</b><ul class="list">${(analysis.weaknesses || []).map((s) => `<li>${escapeHtml(s)}</li>`).join('') || '<li>—</li>'}</ul></div>
    </div>`
        : ''
    }
    ${
      analysis?.recommendations?.length
        ? `<h2>توصیه‌های دورهٔ بعد</h2><ul class="list">${analysis.recommendations.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul>`
        : ''
    }

    <div class="stats" style="margin-top:18px;">
      <div class="stat"><div class="n">${faDigits(onTime)}</div><div class="l">تحویل به‌موقع</div></div>
      <div class="stat"><div class="n">${avgQuality ? faDigits(avgQuality) : '—'}</div><div class="l">میانگین کیفیت (از ۵)</div></div>
      <div class="stat"><div class="n">${faDigits(sessions.filter((s) => s.status === 'canceled').length)}</div><div class="l">لغو جلسه</div></div>
    </div>
  </div>
  <div class="foot">
    <div>دفتر کلاس — سامانهٔ مدیریت شاگردان زبان</div>
    <div class="sign">امضای استاد</div>
  </div>
</div>
<p class="noprint" style="text-align:center; margin-top:16px;">
  <button onclick="window.print()" style="font-family:inherit; font-size:14px; padding:10px 28px; border-radius:10px; border:0; background:#0f172a; color:#fff; cursor:pointer;">چاپ / ذخیرهٔ PDF</button>
</p>
</body>
</html>`
    // مرحلهٔ ۱۵ ممیزی — پاسخِ توکن‌دارِ شخصی: بدون کش
    return new NextResponse(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
  } catch (e) {
    // دور ۶۶ — خطا از دروازهٔ مرکزی با پیام فارسی خودِ مسیر
    return errorResponse(e, { scope: 'GET /api/report-card', fallback: 'خطا در ساخت کارنامه' })
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
