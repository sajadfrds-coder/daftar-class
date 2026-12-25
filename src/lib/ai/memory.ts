/**
 * ai/memory — حافظهٔ گفتگو، نیازسنجی شاگرد و زمینهٔ داده‌محور.
 * دور ۳۴ (مرحلهٔ ۲۹ ممیزی): از ai.ts تک‌پارچه جدا شد.
 */

import { db } from '@/lib/db'
import { formatJalali } from '@/lib/jalali'
import { tehranDayKey } from '@/lib/tz'
import { aiJson, INJECTION_PATTERNS, type ChatMessage } from './providers'
import type { StudentScope } from './scope'
import { SCOPE_RULE_SHORT, SCOPE_RULE_STUDENT } from './scope'

/** ورودی شاگرد را پاک‌سازی می‌کند — دستورهای مخرب را خنثی می‌کند.
 *  • سقف پیش‌فرض ۸۰۰۰ حرف است (با سقفِ استاد در diarioLimits هم‌خوان)؛ قبلاً
 *    سقفِ ثابت ۲۰۰۰ بود و متن‌های بلندِ مجازِ استاد بی‌صدا کوتاه می‌شد.
 *  • رشته‌های تیک‌تایی «""» خنثی می‌شوند تا شاگرد نتواند از بلوک """متن"""
 *    پرامپت‌ها بیرون بزند (بازی با جداکننده). */
export function sanitizeStudentInput(text: string, maxLen = 8000): string {
  const cap = Math.max(200, Math.min(8000, Math.round(maxLen) || 8000))
  let out = text.slice(0, cap)
  for (const p of INJECTION_PATTERNS) {
    if (p.test(out)) {
      out = out.replace(p, '[متن حذف‌شده]')
    }
  }
  // خنثی‌سازی جداکنندهٔ بلوک — خروج فرار از «"""» دیگر ممکن نیست
  out = out.replace(/"{2,}/g, '〝')
  return out
}

// ————————— حافظهٔ گفتگو (AIConversation) —————————

export async function saveMemory(opts: {
  studentId?: string | null
  teacherId?: string | null
  chatId?: string | null
  role: 'user' | 'assistant'
  mode?: string
  content: string
}): Promise<void> {
  try {
    await db.aIConversation.create({
      data: {
        studentId: opts.studentId ?? null,
        teacherId: opts.teacherId ?? null,
        chatId: opts.chatId ?? null,
        role: opts.role,
        mode: opts.mode || 'tutor',
        content: opts.content.slice(0, 4000),
      },
    })
  } catch { /* حافظه نباید جریان اصلی را بشکند */ }
}

export async function loadMemory(opts: {
  studentId?: string | null
  teacherId?: string | null
  chatId?: string | null
  take?: number
}): Promise<ChatMessage[]> {
  const where = opts.studentId
    ? { studentId: opts.studentId }
    : opts.teacherId
      ? { teacherId: opts.teacherId }
      : opts.chatId
        ? { chatId: opts.chatId }
        : null
  if (!where) return []
  const rows = await db.aIConversation.findMany({
    where,
    orderBy: { at: 'desc' },
    take: opts.take ?? 12,
  })
  return rows
    .reverse()
    .map((r) => ({ role: r.role === 'user' ? 'user' as const : 'assistant' as const, content: r.content }))
}

/** پاک‌کردن حافظهٔ گفتگو (شاگرد /ai جدید یا استاد) */
export async function clearMemory(opts: {
  studentId?: string | null
  teacherId?: string | null
}): Promise<number> {
  const where = opts.studentId ? { studentId: opts.studentId } : opts.teacherId ? { teacherId: opts.teacherId } : null
  if (!where) return 0
  const r = await db.aIConversation.deleteMany({ where })
  return r.count
}

// ————————— زمینهٔ غنی (Grounding) —————————

// ————————— موتور نیازهای واقعی شاگرد (نسخهٔ ۱۰) —————————

export interface StudentNeeds {
  /** بلوک متنی آماده برای تزریق به پرامپت‌ها */
  block: string
  /** الگوهای خطای تکرارشونده از فیدبک متن‌های روزانهٔ اخیر */
  topErrorPatterns: { label: string; count: number; example?: string }[]
  openTaskCount: number
  overdueTaskCount: number
  dueVocabCount: number
  practiceWeekMin: number
  monthlyGoalMin: number | null
  lastSessionDays: number | null
  /** ——— نسخهٔ ۱۱ ——— */
  /** کل فلش‌کارت‌ها و تعداد مسلط‌شده‌ها (جعبهٔ لایتنر ۴+) */
  vocabTotal: number
  vocabMastered: number
  /** نمونهٔ واژه‌های اسپانیایی که این شاگرد واقعاً بلد است */
  knownVocabSample: string[]
  /** روزهای پیاپیِ فرستادن متن روزانه (به روزِ تهران) */
  diarioStreakDays: number
  /** میانگین نمرهٔ ۵ متن روزانهٔ اخیر */
  diarioRecentAvg: number | null
  /** فاصله از آخرین متن روزانه */
  lastTextDays: number | null
  /** جلسات برگزار/لغو در ۳۰ روز اخیر */
  heldSessions30d: number
  canceledSessions30d: number
  /** روند نمرات اخیر (نرمال‌شده) */
  gradeTrend: 'up' | 'down' | 'flat' | null
}

/**
 * نیازهای واقعی این شاگرد را از داده‌های خام کلاس استخراج می‌کند (نسخهٔ ۱۱):
 *  • الگوهای خطای تکرارشونده (از aiMeta متن‌های روزانهٔ اخیر)
 *  • تکالیف باز/سررسیدگذشته، فلش‌کارت‌های سررسید، دقایق تمرین هفته، فاصله از آخرین جلسه
 *  • جدید: تسلط واژگان (جعبهٔ لایتنر)، استمرار و میانگین نمرهٔ متن روزانه،
 *    روند نمرات، حضور/لغو جلسات در ۳۰ روز اخیر
 * همهٔ فرایندهای AI (گفتگو، فیدبک، مولدها) از این بلوک تغذیه می‌شوند تا پاسخ‌ها
 * «مبتنی بر نیاز واقعی استاد و دانشجو» باشند، نه کلیشه.
 */
export async function buildStudentNeeds(studentId: string): Promise<StudentNeeds | null> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000)
  const monthAgo = new Date(Date.now() - 30 * 24 * 3600_000)
  const [openTasks, dueCards, practiceAgg, lastSession, recentTexts, student, vocabCards, grades, sessions30, lastText] = await Promise.all([
    db.task.findMany({
      where: { studentId, status: 'pending' },
      select: { title: true, dueDate: true },
      take: 20,
    }),
    db.vocabCard.count({ where: { studentId, nextReviewAt: { lte: new Date() } } }),
    db.submission.aggregate({
      where: { task: { studentId }, practiceSeconds: { not: null }, submittedAt: { gte: weekAgo } },
      _sum: { practiceSeconds: true },
    }),
    db.session.findFirst({
      where: { studentId, status: { in: ['held', 'makeup'] } },
      orderBy: { date: 'desc' },
      select: { date: true },
    }),
    db.dailyText.findMany({
      where: { studentId, status: 'feedbacked' },
      orderBy: { at: 'desc' }, take: 14,
      select: { at: true, aiScore: true, aiMeta: true },
    }),
    db.student.findUnique({
      where: { id: studentId },
      select: { monthlyGoalMinutes: true },
    }),
    // ——— داده‌های جدید نسخهٔ ۱۱ ———
    db.vocabCard.findMany({ where: { studentId }, select: { front: true, box: true }, take: 400 }),
    db.gradeEntry.findMany({ where: { studentId }, orderBy: { at: 'desc' }, take: 10, select: { score: true, maxScore: true } }),
    db.session.findMany({ where: { studentId, date: { gte: monthAgo } }, select: { status: true } }),
    db.dailyText.findFirst({ where: { studentId }, orderBy: { at: 'desc' }, select: { at: true } }),
  ])

  // ——— الگوهای خطای تکرارشونده از aiMeta متن‌های روزانه ———
  const typeCount = new Map<string, { count: number; example?: string }>()
  for (const row of recentTexts) {
    try {
      const m = JSON.parse(row.aiMeta || 'null') as { corrections?: { wrong?: string; right?: string; why?: string; type?: string }[] } | null
      if (!m?.corrections) continue
      for (const c of m.corrections) {
        if (!c?.wrong || !c?.right) continue
        const label = String(c.type || 'گرامر').slice(0, 20)
        const cur = typeCount.get(label) || { count: 0 }
        cur.count++
        if (!cur.example) cur.example = `«${String(c.wrong).slice(0, 40)}» ← «${String(c.right).slice(0, 40)}»`
        typeCount.set(label, cur)
      }
    } catch { /* بی‌اهمیت */ }
  }
  const topErrorPatterns = [...typeCount.entries()]
    .map(([label, v]) => ({ label, count: v.count, example: v.example }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 3)

  const now = Date.now()
  const overdueTaskCount = openTasks.filter((t) => t.dueDate && t.dueDate.getTime() < now).length
  const practiceWeekMin = Math.round((practiceAgg._sum.practiceSeconds ?? 0) / 60)
  const lastSessionDays = lastSession ? Math.floor((now - lastSession.date.getTime()) / 86400_000) : null
  const monthlyGoalMin = student?.monthlyGoalMinutes ?? null

  // ——— تسلط واژگان (نسخهٔ ۱۱) ———
  const vocabTotal = vocabCards.length
  const vocabMastered = vocabCards.filter((c) => c.box >= 4).length
  const knownVocabSample = [...new Set(vocabCards.map((c) => c.front).filter(Boolean))].slice(0, 40)

  // ——— عادت متن روزانه: استمرار به روزِ تهران + میانگین نمره (نسخهٔ ۱۱) ———
  // دور ۶۷: dayKey محلیِ «en-CA تهران» حذف شد — کلیدِ روز از tehranDayKeyِ
  // مرجعِ واحدِ tz می‌آید (محاسبهٔ درون‌حافظه، ماندگاری ندارد؛ هم‌ارزی قفل شده)
  const textDays = new Set(recentTexts.map((t) => tehranDayKey(t.at)))
  let diarioStreakDays = 0
  const cursor = new Date()
  if (!textDays.has(tehranDayKey(cursor))) cursor.setDate(cursor.getDate() - 1) // استمرار تا دیروز هم معتبر است
  while (textDays.has(tehranDayKey(cursor))) { diarioStreakDays++; cursor.setDate(cursor.getDate() - 1) }
  const recentScores = recentTexts.map((t) => t.aiScore).filter((v): v is number => v != null).slice(0, 5)
  const diarioRecentAvg = recentScores.length ? Math.round(recentScores.reduce((a, b) => a + b, 0) / recentScores.length) : null
  const lastTextDays = lastText ? Math.floor((now - lastText.at.getTime()) / 86400_000) : null

  // ——— روند نمرات (نرمال‌شده به درصد) ———
  const pcts = grades.map((g) => (g.maxScore ? g.score / g.maxScore : null)).filter((v): v is number => v != null)
  let gradeTrend: StudentNeeds['gradeTrend'] = null
  if (pcts.length >= 4) {
    const half = Math.floor(pcts.length / 2)
    const newerAvg = pcts.slice(0, half).reduce((a, b) => a + b, 0) / Math.max(1, half)
    const olderAvg = pcts.slice(half).reduce((a, b) => a + b, 0) / Math.max(1, pcts.length - half)
    gradeTrend = newerAvg - olderAvg > 0.08 ? 'up' : olderAvg - newerAvg > 0.08 ? 'down' : 'flat'
  }

  // ——— حضور جلسات در ۳۰ روز اخیر ———
  const heldSessions30d = sessions30.filter((s) => s.status === 'held' || s.status === 'makeup').length
  const canceledSessions30d = sessions30.filter((s) => s.status === 'canceled').length

  // ——— بلوک متنی ———
  const bullets: string[] = []
  for (const p of topErrorPatterns) {
    bullets.push(`• الگوی خطای تکرارشونده: ${p.label} — ${p.count} خطا در متن‌های اخیر${p.example ? ` (نمونه: ${p.example})` : ''} → در تمرین‌ها و توضیح‌ها روی همین تمرکز کن`)
  }
  if (openTasks.length) {
    bullets.push(`• ${openTasks.length} تکلیف باز${overdueTaskCount ? ` (${overdueTaskCount} مورد از موعد گذشته)` : ''}${openTasks[0] ? ` — نزدیک‌ترین: «${openTasks[0].title.slice(0, 60)}»` : ''}`)
  }
  if (vocabTotal) {
    bullets.push(`• واژگان: ${vocabTotal} فلش‌کارت (${vocabMastered} مسلط، ${dueCards} مرورِ امروز سررسیده)${knownVocabSample.length ? ` — واژه‌های بلدش: ${knownVocabSample.slice(0, 25).join('، ')}` : ''} → در مثال‌ها از همین واژه‌ها استفاده کن`)
  }
  if (recentTexts.length) {
    bullets.push(`• عادت متن روزانه: ${diarioStreakDays ? `${diarioStreakDays} روز پیاپی` : 'پیوسته نیست'}${diarioRecentAvg != null ? ` | میانگین نمرهٔ متن‌های اخیر ${diarioRecentAvg}/۲۰` : ''}${lastTextDays != null ? ` | آخرین متن ${lastTextDays} روز پیش` : ''}${lastTextDays != null && lastTextDays >= 3 ? ' — تشویقش کن امروز متن بفرستد' : ''}`)
  }
  if (gradeTrend) {
    bullets.push(`• روند نمرات اخیر: ${gradeTrend === 'up' ? 'صعودی' : gradeTrend === 'down' ? 'نزولی (پیگیری لازم)' : 'ثابت'} در ${pcts.length} نمرهٔ آخر`)
  }
  if (heldSessions30d || canceledSessions30d) {
    bullets.push(`• ۳۰ روز اخیر: ${heldSessions30d} جلسهٔ برگزار${canceledSessions30d ? ` و ${canceledSessions30d} جلسهٔ لغو` : ''}${heldSessions30d === 0 ? ' — بدون جلسه؛ پیگیری وقت لازم است' : ''}`)
  }
  bullets.push(`• تمرین ثبت‌شدهٔ این هفته: ${practiceWeekMin} دقیقه${monthlyGoalMin ? ` (هدف ماهانه: ${Math.round(monthlyGoalMin / 4)} دقیقه در هفته)` : ''}${practiceWeekMin < 30 ? ' — کم است؛ تشویق به تمرین روزانهٔ کوتاه' : ''}`)
  if (lastSessionDays != null && lastSessionDays >= 10) bullets.push(`• آخرین جلسه ${lastSessionDays} روز پیش بوده — پیگیری وضعیتش لازم است`)

  const block = bullets.length
    ? `[نیازهای فعلی این شاگرد — از داده‌های واقعی؛ در شخصی‌سازی پاسخ/فیدبک/تمرین به این‌ها اولویت بده]\n${bullets.join('\n')}`
    : ''

  return {
    block,
    topErrorPatterns,
    openTaskCount: openTasks.length,
    overdueTaskCount,
    dueVocabCount: dueCards,
    practiceWeekMin,
    monthlyGoalMin,
    lastSessionDays,
    vocabTotal,
    vocabMastered,
    knownVocabSample,
    diarioStreakDays,
    diarioRecentAvg,
    lastTextDays,
    heldSessions30d,
    canceledSessions30d,
    gradeTrend,
  }
}

export interface StudentContext {
  student: {
    id: string; name: string; level: string | null; goal: string | null
    learningStyle: string | null; tags: string | null; xp: number
    monthlyGoalMinutes: number | null; teacherId: string | null
  }
  context: string
  dueVocab: { front: string; back: string }[]
}

/** ساخت زمینهٔ کامل یادگیری شاگرد — همهٔ مولدها و گفتگو از این تغذیه می‌شوند */
export async function buildStudentContext(studentId: string, teacherId?: string): Promise<StudentContext | null> {
  const s = await db.student.findUnique({
    where: { id: studentId },
    select: {
      id: true, name: true, level: true, goal: true, learningStyle: true, tags: true,
      xp: true, monthlyGoalMinutes: true, teacherId: true,
    },
  })
  if (!s) return null
  if (teacherId && s.teacherId && s.teacherId !== teacherId) return null

  const weekAgo = new Date(Date.now() - 7 * 24 * 3600_000)
  const monthAgo = new Date(Date.now() - 30 * 24 * 3600_000)
  const [sessions, tasks, grades, attempts, dueCards, practiceMin, pendingTasks] = await Promise.all([
    db.session.findMany({
      where: { studentId, status: { in: ['held', 'makeup'] } },
      orderBy: { date: 'desc' }, take: 8,
      select: { date: true, topics: true, durationMin: true },
    }),
    db.task.findMany({
      where: { studentId }, orderBy: { createdAt: 'desc' }, take: 8,
      select: { title: true, status: true, createdAt: true, submission: { select: { quality: true, feedback: true } } },
    }),
    db.gradeEntry.findMany({ where: { studentId }, orderBy: { at: 'desc' }, take: 8, select: { title: true, score: true, maxScore: true, kind: true } }),
    db.examAttempt.findMany({ where: { studentId }, orderBy: { startedAt: 'desc' }, take: 3, select: { score: true, finishedAt: true, exam: { select: { title: true } } } }),
    db.vocabCard.findMany({ where: { studentId, nextReviewAt: { lte: new Date() } }, orderBy: { nextReviewAt: 'asc' }, take: 6, select: { front: true, back: true } }),
    db.submission.aggregate({ where: { task: { studentId }, practiceSeconds: { not: null }, submittedAt: { gte: weekAgo } }, _sum: { practiceSeconds: true } }),
    db.task.count({ where: { studentId, status: 'pending' } }),
  ])

  const heldCount = sessions.length
  const practiceWeekMin = Math.round((practiceMin._sum.practiceSeconds ?? 0) / 60)
  const lines = [
    `نام: ${s.name} | سطح: ${s.level || 'نامشخص'} | هدف یادگیری: ${s.goal || '—'} | سبک یادگیری: ${s.learningStyle || 'نامشخص'}`,
    s.tags ? `برچسب‌ها: ${s.tags}` : null,
    `جلسات اخیر: ${sessions.map((x) => `${formatJalali(x.date)} «${x.topics}» (${x.durationMin} دقیقه)`).join('؛ ') || '—'}`,
    `تکالیف اخیر: ${tasks.map((t) => `«${t.title}» ${t.status}${t.submission?.quality ? ` کیفیت ${t.submission.quality}/5` : ''}`).join('؛ ') || '—'} | تکلیف باز: ${pendingTasks}`,
    `نمرات اخیر: ${grades.map((g) => `${g.title}: ${g.score}/${g.maxScore} (${g.kind})`).join('؛ ') || '—'}`,
    attempts.length ? `آزمون‌ها: ${attempts.map((a) => `${a.exam.title}: ${a.score ?? '?'}/100`).join('؛ ')}` : null,
    `تمرین این هفته: ${practiceWeekMin} دقیقه${s.monthlyGoalMinutes ? ` (هدف ماهانه: ${s.monthlyGoalMinutes} دقیقه)` : ''} | XP: ${s.xp}`,
    dueCards.length ? `فلش‌کارت‌های امروزِ او: ${dueCards.map((c) => `${c.front} = ${c.back}`).join('، ')}` : null,
    heldCount >= 2 && sessions[0].date < monthAgo ? 'هشدار: آخرین جلسات پراکنده‌اند' : null,
  ].filter(Boolean)

  // نیازهای واقعی شاگرد (نسخهٔ ۱۰) — الگوی خطا، تکلیف باز، مرور واژه — تزریق به همهٔ مولدهای مبتنی بر context
  try {
    const needs = await buildStudentNeeds(studentId)
    if (needs?.block) lines.push(needs.block)
  } catch { /* نیازها نباید زمینه را بشکنند */ }

  return {
    student: {
      id: s.id, name: s.name, level: s.level, goal: s.goal, learningStyle: s.learningStyle,
      tags: s.tags, xp: s.xp, monthlyGoalMinutes: s.monthlyGoalMinutes, teacherId: s.teacherId,
    },
    context: lines.join('\n'),
    dueVocab: dueCards,
  }
}

// ————————— گفتگوی شاگرد با حافظه + زمینه —————————

/**
 * زمینهٔ گفتگو از محدودهٔ «از پیش ساخته‌شده» — بدون کوئری اضافه (نسخهٔ ۱۱).
 * داده‌ها: جلسات + جزوه‌ها + فهرست ممنوع + نیازها + واژه‌های واقعی خود شاگرد.
 */
export function chatGroundingBlock(
  scope: StudentScope | null,
  needs: StudentNeeds | null,
  dueCards: { front: string; back: string }[],
  mode: 'tutor' | 'conversation',
): string {
  if (!scope) return ''
  if (scope.scopeEmpty) {
    return [
      'محدودهٔ آموزشی: هیچ جلسه یا جزوه‌ای برای این شاگرد ثبت نشده — فقط ساده‌ترین مباحث جلسهٔ اول (سلام و خداحافظی، معرفی خود، حاضرِ ser/estar/tener، اعداد و رنگ‌ها) و املاء/تلفظ.',
      SCOPE_RULE_SHORT,
    ].join('\n')
  }
  const parts: string[] = []
  if (scope.sessions.length) {
    parts.push(`موضوعات تدریس‌شده در جلسات این شاگرد: ${scope.sessions.slice(0, 12).map((x) => x.topics).join('؛ ')}`)
  }
  if (scope.handouts.length) {
    parts.push(`جزوه‌های تدریس‌شده به همین شاگرد: ${scope.handouts.slice(0, 8).map((h) => `«${h.title}»${h.analysis?.topics?.length ? ` (${h.analysis.topics.slice(0, 4).join('، ')})` : ''}`).join('؛ ')}`)
  }
  if (scope.forbiddenTenses.length) {
    parts.push(`مباحث ممنوع (تدریس‌نشده — آموزش/تصحیح/تمرین‌سازی برایشان ممنوع): ${scope.forbiddenTenses.map((t) => t.fa).join('، ')}`)
  }
  if (needs?.block) parts.push(needs.block)
  // ——— داده‌محوری گفتگو (نسخهٔ ۱۱): واژه‌ها و متن‌های خودِ شاگرد ———
  if (mode === 'conversation') {
    const known = needs?.knownVocabSample ?? []
    if (known.length) parts.push(`واژه‌های اسپانیایی که این شاگرد واقعاً بلد است (در گفتگو اولویت با همین‌ها): ${known.slice(0, 30).join('، ')}`)
    const recentTexts = scope.lastTexts.slice(0, 2)
    if (recentTexts.length) {
      parts.push(`آخرین متن روزانه‌هایش: ${recentTexts.map((t) => `«${t.content.replace(/\s+/g, ' ').slice(0, 120)}»`).join(' | ')}`)
    }
  }
  if (dueCards.length) {
    parts.push(`واژه‌های مرورِ امروزِ این شاگرد (اگر مرتبط شد طبیعی از آن‌ها استفاده کن): ${dueCards.map((c) => `${c.front} (${c.back})`).join('، ')}`)
  }
  parts.push(SCOPE_RULE_STUDENT)
  return parts.join('\n')
}

/** سازگاری با نسخهٔ قبل — زمینهٔ گفتگو (اگر scope/needs از قبل ساخته شده پاسشان بده تا کوئری تکراری نزند) */
