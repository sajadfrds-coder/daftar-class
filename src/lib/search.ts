import { db } from '@/lib/db'

/**
 * جستجوی سراسری — در همهٔ موجودیت‌ها با یک کوئری.
 */

export interface SearchResult {
  type: 'student' | 'task' | 'session' | 'resource' | 'handout' | 'exam'
  id: string
  title: string
  subtitle: string | null
  meta: Record<string, unknown>
}

export async function globalSearch(
  query: string,
  opts: { limit?: number } = {}
): Promise<SearchResult[]> {
  const q = query.trim().toLowerCase()
  if (q.length < 2) return []
  const limit = opts.limit ?? 20

  const results: SearchResult[] = []

  // شاگردها
  try {
    const students = await db.student.findMany({
      where: {
        OR: [
          { name: { contains: q } },
          { email: { contains: q } },
          { level: { contains: q } },
          { tags: { contains: q } },
        ],
        archived: false,
      },
      select: { id: true, name: true, level: true, status: true },
      take: 5,
    })
    results.push(...students.map((s) => ({
      type: 'student' as const,
      id: s.id,
      title: s.name,
      subtitle: s.level ? `سطح ${s.level}` : s.status,
      meta: { status: s.status },
    })))
  } catch { /* ادامه */ }

  // تکالیف
  try {
    const tasks = await db.task.findMany({
      where: { title: { contains: q } },
      select: { id: true, title: true, status: true, student: { select: { name: true } } },
      take: 5,
    })
    results.push(...tasks.map((t) => ({
      type: 'task' as const,
      id: t.id,
      title: t.title,
      subtitle: `${t.student.name} — ${t.status}`,
      meta: { status: t.status },
    })))
  } catch { /* ادامه */ }

  // جلسات
  try {
    const sessions = await db.session.findMany({
      where: { topics: { contains: q } },
      select: { id: true, topics: true, date: true, student: { select: { name: true } } },
      take: 5,
      orderBy: { date: 'desc' },
    })
    results.push(...sessions.map((s) => ({
      type: 'session' as const,
      id: s.id,
      title: s.topics,
      subtitle: `${s.student.name} — ${s.date.toISOString().split('T')[0]}`,
      meta: { date: s.date },
    })))
  } catch { /* ادامه */ }

  // منابع
  try {
    const resources = await db.resource.findMany({
      where: {
        OR: [
          { title: { contains: q } },
          { description: { contains: q } },
          { tags: { contains: q } },
        ],
      },
      select: { id: true, title: true, tags: true },
      take: 5,
    })
    results.push(...resources.map((r) => ({
      type: 'resource' as const,
      id: r.id,
      title: r.title,
      subtitle: r.tags || null,
      meta: {},
    })))
  } catch { /* ادامه */ }

  // جزوه‌ها
  try {
    const handouts = await db.handout.findMany({
      where: {
        OR: [
          { title: { contains: q } },
          { content: { contains: q } },
          { tags: { contains: q } },
        ],
      },
      select: { id: true, title: true, level: true },
      take: 5,
    })
    results.push(...handouts.map((h) => ({
      type: 'handout' as const,
      id: h.id,
      title: h.title,
      subtitle: h.level || null,
      meta: {},
    })))
  } catch { /* ادامه */ }

  return results.slice(0, limit)
}
