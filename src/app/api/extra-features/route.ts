import { NextResponse } from 'next/server'
import { teacherOnly, teacherContext, assertOwnedStudent, errorResponse } from '@/lib/rbac'
import {
  generateReportCard, formatReportCardHtml,
  getCompetencyMatrix,
  getCurriculumProgress,
  createGoal, getGoals, updateGoalProgress,
  sendBulkNotification,
  suggestStudyGroups,
  sendPaymentReminders,
  getTermSummary, formatTermSummaryHtml,
  generateCertificate, formatCertificateHtml,
} from '@/lib/extra-features'
import { safeJson } from '@/lib/request-guard'  // دور ۴۹ — سقف بدنهٔ JSON

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request) {
  // گارد احراز هویت: گزارش‌ها و عملیات گروهی فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const { searchParams } = new URL(request.url)
    const action = searchParams.get('action')
    const studentId = searchParams.get('studentId')
    // مرحلهٔ ۱۰ ممیزی (P1) — دادهٔ شاگردِ استادِ دیگر → 404
    if (studentId) {
      const teacher = await teacherContext(request)
      await assertOwnedStudent(teacher, studentId)
    }
    const format = searchParams.get('format')

    if (action === 'report_card' && studentId) {
      const from = searchParams.get('from') ? new Date(searchParams.get('from')!) : new Date(Date.now() - 90 * 24 * 3600_000)
      const to = searchParams.get('to') ? new Date(searchParams.get('to')!) : new Date()
      const rc = await generateReportCard(studentId, from, to)
      if (!rc) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
      if (format === 'telegram') return NextResponse.json({ ok: true, text: formatReportCardHtml(rc) })
      return NextResponse.json({ ok: true, reportCard: rc })
    }

    if (action === 'competency' && studentId) {
      const matrix = await getCompetencyMatrix(studentId)
      if (!matrix) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
      return NextResponse.json({ ok: true, matrix })
    }

    if (action === 'curriculum' && studentId) {
      const progress = await getCurriculumProgress(studentId)
      if (!progress) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
      return NextResponse.json({ ok: true, progress })
    }

    if (action === 'goals' && studentId) {
      const goals = await getGoals(studentId)
      return NextResponse.json({ ok: true, goals })
    }

    if (action === 'study_groups') {
      const groups = await suggestStudyGroups()
      return NextResponse.json({ ok: true, groups })
    }

    if (action === 'term_summary') {
      const from = searchParams.get('from') ? new Date(searchParams.get('from')!) : new Date(Date.now() - 90 * 24 * 3600_000)
      const to = searchParams.get('to') ? new Date(searchParams.get('to')!) : new Date()
      const summary = await getTermSummary(from, to)
      if (format === 'telegram') return NextResponse.json({ ok: true, text: formatTermSummaryHtml(summary) })
      return NextResponse.json({ ok: true, summary })
    }

    if (action === 'certificate' && studentId) {
      const courseName = searchParams.get('course') || 'دوره زبان اسپانیایی'
      const cert = await generateCertificate(studentId, courseName)
      if (!cert) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
      if (format === 'telegram') return NextResponse.json({ ok: true, text: formatCertificateHtml(cert) })
      return NextResponse.json({ ok: true, certificate: cert })
    }

    if (action === 'payment_reminders') {
      const sent = await sendPaymentReminders()
      return NextResponse.json({ ok: true, sent })
    }

    return NextResponse.json({ error: 'action نامعتبر' }, { status: 400 })
  } catch (e) {
    return errorResponse(e)
  }
}

export async function POST(request: Request) {
  // گارد احراز هویت: گزارش‌ها و عملیات گروهی فقط برای استادِ واردشده
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    const body = await safeJson<Record<string, any>>(request)
    const { action } = body

    if (action === 'create_goal') {
      const { studentId, title, targetDate } = body
      const goal = await createGoal(studentId, title, new Date(targetDate))
      return NextResponse.json({ ok: true, goal })
    }

    if (action === 'update_goal') {
      const { studentId, goalId, progress } = body
      await updateGoalProgress(studentId, goalId, progress)
      return NextResponse.json({ ok: true })
    }

    if (action === 'bulk_notify') {
      const { message, target, level, via } = body
      const result = await sendBulkNotification(message, target || 'all', level, via || 'telegram')
      return NextResponse.json({ ok: true, ...result })
    }

    return NextResponse.json({ error: 'action نامعتبر' }, { status: 400 })
  } catch (e) {
    return errorResponse(e)
  }
}
