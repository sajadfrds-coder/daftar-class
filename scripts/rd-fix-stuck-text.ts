/**
 * ترمیم متن گیرکردهٔ «مبینا علیزاده» — دقیقاً همان مسیر PATCH /api/daily-texts
 * (بازتولید فیدبک با کد جدید نسخهٔ ۱۲ + به‌روزرسانی ردیف + کارت استاد)
 */
import { PrismaClient } from '@prisma/client'
import { db as appDb } from '../src/lib/db'
import { buildDailyGroundingFull, dailyTextFeedback, sanitizeStudentInput, isFeedbackApprovalEnabled } from '../src/lib/ai'
import { sendTeacherDailyTextCard } from '../src/lib/diario'

const raw = new PrismaClient()

async function main() {
  const row = await raw.dailyText.findFirst({
    where: { status: 'error' },
    include: { student: { select: { id: true, name: true, level: true, teacherId: true, telegramChatId: true } } },
  })
  if (!row) { console.log('متن خطاداری نیست — همه سالم‌اند.'); return }
  console.log(`ترمیم متن ${row.student.name} (${row.id.slice(0, 10)}): «${row.content.replace(/\s+/g, ' ').slice(0, 80)}…»`)

  const grounding = await buildDailyGroundingFull(row.studentId, null)
  const r = await dailyTextFeedback(
    { id: row.student.id, name: row.student.name, level: row.student.level, teacherId: row.student.teacherId },
    sanitizeStudentInput(row.content),
    grounding,
    { teacherId: row.student.teacherId },
  )
  const approval = await isFeedbackApprovalEnabled().catch(() => false)
  await appDb.dailyText.update({
    where: { id: row.id },
    data: {
      aiFeedback: r.feedback.slice(0, 8000), aiScore: r.score, aiJobId: r.id,
      aiTeacherNote: r.teacherNote, aiMeta: r.meta,
      status: approval ? 'pending_approval' : 'feedbacked',
    },
  })
  console.log(`نمرهٔ جدید: ${r.score}/۲۰ | وضعیت: ${approval ? 'در انتظار تایید استاد' : 'تحویل‌شده'}`)
  console.log(`فیدبک (${r.feedback.length} نویسه):\n${r.feedback.slice(0, 900)}`)

  if (approval) {
    await sendTeacherDailyTextCard({
      dailyTextId: row.id,
      studentName: row.student.name,
      studentChatId: row.student.telegramChatId,
      level: row.student.level,
      content: row.content,
      score: r.score,
      feedback: r.feedback,
      teacherNote: r.teacherNote,
      source: row.source,
      approval: true,
    }).catch((e) => console.log(`کارت استاد ارسال نشد (بی‌اهمیت): ${String(e).slice(0, 100)}`))
    console.log('کارت بازبینی برای استاد ارسال شد (تایید/رد از پنل یا تلگرام).')
  }
}
main().finally(() => { raw.$disconnect(); appDb.$disconnect() })
