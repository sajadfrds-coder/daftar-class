/**
 * ai/chat — گفتگوی استاد با دستیار و ساخت پروندهٔ گفتگو (scope/dossier).
 * دور ۳۴ (مرحلهٔ ۲۹ ممیزی): از ai.ts تک‌پارچه جدا شد.
 */

import { db } from '@/lib/db'
import { aiComplete, BASE_ES } from './providers'
import { sanitizeStudentInput, loadMemory, saveMemory, buildStudentContext, chatGroundingBlock } from './memory'
import { buildStudentScope, SCOPE_RULE_STRICT } from './scope'
import { isThinkingEnabled } from './core'
import { buildStudentNeeds, type StudentNeeds } from './memory'
import type { ChatMessage } from './providers'
import type { StudentScope } from './scope'

export async function buildChatScope(
  studentId: string,
  existingScope?: StudentScope | null,
  existingNeeds?: StudentNeeds | null,
): Promise<string> {
  let scope: StudentScope | null = existingScope ?? null
  if (!scope) {
    try { scope = await buildStudentScope(studentId, null) } catch { /* محدوده نباید گفتگو را بشکند */ }
  }
  if (!scope) return ''
  let needs: StudentNeeds | null = existingNeeds ?? null
  if (!needs) {
    try { needs = await buildStudentNeeds(studentId) } catch { /* نیازها نباید گفتگو را بشکند */ }
  }
  return chatGroundingBlock(scope, needs, [], 'tutor')
}

/**
 * پروندهٔ کامل شاگرد برای گفتگو (نسخهٔ ۱۲) — عمیق‌تر از chatGroundingBlock:
 * پروفایل + تاریخب جلسات با مدت + گزیدهٔ متن جزوه‌ها + چک‌لیست تکالیف باز
 * + نمرات اخیر + هدف/سبک یادگیری + ۳ متن روزانهٔ اخیر با نمرهٔ — همه از دادههای واقعی ثبت‌شدهٔ استاد.
 */
async function buildChatDossierRich(
  scope: StudentScope | null,
  needs: StudentNeeds | null,
  due: { front: string; back: string }[],
  mode: 'tutor' | 'conversation',
): Promise<string> {
  if (!scope) return ''
  if (scope.scopeEmpty) return chatGroundingBlock(scope, needs, due, mode)
  const parts: string[] = []
  const st = scope.student
  parts.push(
    `پروفایل: ${st.name}، سطح ${st.level}` +
      (st.goal ? `، هدف یادگیری: ${st.goal}` : '') +
      (st.learningStyle ? `، سبک یادگیری ترجیحی: ${st.learningStyle}` : '')
  )
  if (scope.sessions.length) {
    parts.push(
      `موضوعات جلسات تدریس‌شده (جدیدترین اول): ${scope.sessions
        .slice(0, 20)
        .map((x) => `«${x.topics}» (${x.durationMin} دقیقه)`)
        .join('؛ ')}`
    )
  }
  if (scope.handouts.length) {
    parts.push(
      `جزوه‌های تدریس‌شده: ${scope.handouts
        .slice(0, 6)
        .map((h) => {
          const excerpt = (h.content || '').replace(/\s+/g, ' ').trim().slice(0, 200)
          const gp = h.analysis?.grammarPoints?.slice(0, 3).join('، ') || ''
          return `«${h.title}»${gp ? ` (نکات گرامر: ${gp})` : ''}${excerpt ? ` — گزیده: «${excerpt}»` : ''}`
        })
        .join('؛ ')}`
    )
  }
  if (scope.openTasks.length) {
    parts.push(
      `تکالیف باز: ${scope.openTasks
        .slice(0, 3)
        .map((t) => {
          const undone = t.items.filter((i) => !i.done).slice(0, 4).map((i) => i.text).join('، ')
          return `«${t.title}»${undone ? ` (موارد ناتمام: ${undone})` : ''}`
        })
        .join('؛ ')}`
    )
  }
  try {
    const grades = await db.gradeEntry.findMany({
      where: { studentId: st.id },
      orderBy: { at: 'desc' }, take: 5,
      select: { title: true, score: true, maxScore: true },
    })
    if (grades.length) parts.push(`نمرات اخیر: ${grades.map((g) => `${g.title}: ${g.score}/${g.maxScore}`).join('، ')}`)
  } catch { /* بی‌اهمیت */ }
  if (scope.forbiddenTenses.length) {
    parts.push(`⛔ مباحث ممنوع (تدریس‌نشده — آموزش/تصحیح/تمرین‌سازی ممنوع): ${scope.forbiddenTenses.map((t) => t.fa).join('، ')}`)
  }
  if (needs?.block) parts.push(needs.block)
  if (mode === 'conversation') {
    const known = needs?.knownVocabSample ?? []
    if (known.length) parts.push(`واژه‌های اسپانیایی که بلد است (اولویت با همین‌ها): ${known.slice(0, 40).join('، ')}`)
  }
  const recentTexts = scope.lastTexts.slice(0, 3)
  if (recentTexts.length) {
    parts.push(
      `آخرین متن‌های روزانهٔ خودش: ${recentTexts
        .map((t) => `«${t.content.replace(/\s+/g, ' ').slice(0, 100)}»${t.aiScore != null ? ` (نمره ${t.aiScore}/۲۰)` : ''}`)
        .join(' | ')}`
    )
  }
  if (due.length) {
    parts.push(`واژه‌های مرور امروزش (اگر طبیعی شد از آن‌ها استفاده کن): ${due.slice(0, 10).map((c) => `${c.front} (${c.back})`).join('، ')}`)
  }
  parts.push(
    SCOPE_RULE_STRICT
  )
  return parts.join('\n')
}


/** گفتگوی استاد با دستیارِ همکار (کوپایلوت) — برنامه‌ریزی، تحلیل، پیش‌نویس پیام */
export async function teacherChat(
  teacher: { id: string; name: string },
  history: ChatMessage[],
  opts: { saveMemory?: boolean } = {}
): Promise<string> {
  const mem = await loadMemory({ teacherId: teacher.id, take: 16 })

  // زمینهٔ کلی کلاس‌ها: نگاه یک‌خطی به همهٔ شاگردها
  const students = await db.student.findMany({
    where: { archived: false },
    select: { id: true, name: true, level: true, sessions: { orderBy: { date: 'desc' }, take: 1, select: { date: true, topics: true } }, tasks: { where: { status: 'pending' }, select: { id: true } } },
    take: 30,
  })
  const overview = students.length
    ? students.map((s) => {
        const last = s.sessions[0]
        const daysSince = last ? Math.floor((Date.now() - new Date(last.date).getTime()) / 86400_000) : null
        const urgent = (daysSince != null && daysSince >= 14) || s.tasks.length >= 3
        return `${s.name} (${s.level || '—'})${last ? ` آخرین درس: «${last.topics}»` : ' بدون جلسه'}${s.tasks.length ? ` | ${s.tasks.length} تکلیف باز` : ''}${urgent ? ' ⚠️نیازمند توجه' : ''}`
      }).join('؛ ')
    : 'هنوز شاگردی ثبت نشده'

  const system = `${BASE_ES}\nالان «دستیارِ همکار استاد» هستی به نام دفتر کلاس. استاد ${teacher.name} با تو مشورت می‌کند: برنامه‌ریزی درس، ایدهٔ فعالیت کلاسی، تحلیل وضعیت شاگردها، پیش‌نویس پیام به شاگرد/والد. جواب‌های کوتاه، عملی و ساخت‌یافته بده (از فهرست و تیتر استفاده کن). به داده‌های واقعی کلاس اشاره کن.\nوضعیت فعلی شاگردها: ${overview}`

  const merged = [...mem, ...history.slice(-10)]
  const reply = await aiComplete(
    [{ role: 'system', content: system }, ...merged.slice(-18)],
    { temperature: 0.7, maxTokens: 1600, thinking: await isThinkingEnabled().catch(() => true), userId: teacher.id }
  )

  if (opts.saveMemory !== false) {
    const lastUser = history.at(-1)?.content
    if (lastUser) await saveMemory({ teacherId: teacher.id, role: 'user', mode: 'copilot', content: lastUser })
    await saveMemory({ teacherId: teacher.id, role: 'assistant', mode: 'copilot', content: reply })
  }
  return reply
}

// ————————————————————————————————————————————————
//  مولدها — نسخهٔ ۶ (۳۰ قابلیت)
// ————————————————————————————————————————————————

