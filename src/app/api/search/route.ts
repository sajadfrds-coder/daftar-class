import { NextResponse } from 'next/server'
import { db, schemaReady } from '@/lib/db'
import { teacherOnly, teacherContext, errorResponse } from '@/lib/rbac'
import {
  searchQueryError,
  rankGroups,
  SEARCH_MAX_Q,
  type SearchRow,
} from '@/lib/global-search-core'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store, private' } as const

/**
 * دور ۸۷ — GET /api/search?q=… — موتورِ جست‌وجوی سراسریِ پنل (بندِ ۸۶ نقشهٔ راه).
 *
 * پالتِ Ctrl+K (دور ۸۱) فقط روی دادهٔ بارگذاری‌شده می‌گشت؛ دفتر کل و پیام‌ها
 * اصلاً در AppData نیستند و تطبیقِ ساده‌لوحانهٔ toLowerCase هم «۹۰» را با
 * «۹۰» و «علی گرامر» (دو واژه) پیدا نمی‌کرد. این مسیر پنج شاخه را موازی
 * می‌خواند — شاگردها، تکالیف، جلسات، دفتر کل (نام فایل/کپشن) و پیام‌های
 * گفتگو — و رتبه‌بندی را به هستهٔ خالصِ global-search-core می‌سپارد
 * (نرمال‌سازیِ فارسی + AND واژه‌ها + امتیازِ قطعی + سقفِ گروه‌ها).
 *
 * مالکیت مثل اینباکسِ چت: استاد فقط شاگردهای خودش را می‌بیند؛ owner همه را.
 * هر شاخه «تازه‌ترین‌ها» پیش‌برداشته می‌شود (PRE_TAKE) و بعد در حافظه
 * رتبه می‌گیرد — یعنی پنجرهٔ جست‌وجو روی همهٔ ردیف‌های قدیمی هم باز است
 * نه فقط دادهٔ صفحه؛ سقفِ هر گروهِ خروجی از SEARCH_GROUP_DEFS می‌آید.
 */

/** پیش‌برداشتِ هر شاخه از DB پیش از رتبه‌بندی در حافظه */
const PRE_TAKE = 200
/** شاگردها هستهٔ مالکیت‌اند و کم‌شمار — همهٔ شاگردهای استاد می‌آیند */
const STUDENT_TAKE = 500

export async function GET(request: Request) {
  const deny = await teacherOnly(request)
  if (deny) return deny
  try {
    await schemaReady
    const teacher = await teacherContext(request)

    const q = (new URL(request.url).searchParams.get('q') ?? '').slice(0, SEARCH_MAX_Q + 8)
    const verr = searchQueryError(q)
    if (verr) {
      return NextResponse.json({ ok: false, error: verr }, { status: 400, headers: NO_STORE })
    }

    // مالکیت مثل اینباکسِ چت: استاد فقط شاگردهای خودش؛ owner همه را
    const scoped =
      teacher.role === 'owner' ? {} : { OR: [{ teacherId: teacher.id }, { teacherId: null }] }
    const students = await db.student.findMany({
      where: { archived: false, ...scoped },
      select: { id: true, name: true, email: true, level: true, notes: true },
      orderBy: { createdAt: 'asc' },
      take: STUDENT_TAKE,
    })
    const ids = students.map((s) => s.id)
    const inStudents = { studentId: { in: ids } }

    const [tasks, sessions, docs, messages] = await Promise.all([
      db.task.findMany({
        where: inStudents,
        orderBy: { updatedAt: 'desc' },
        take: PRE_TAKE,
        select: {
          id: true,
          title: true,
          studentId: true,
          items: { select: { text: true }, orderBy: { order: 'asc' } },
        },
      }),
      db.session.findMany({
        where: inStudents,
        orderBy: { date: 'desc' },
        take: PRE_TAKE,
        select: { id: true, topics: true, notes: true, date: true, studentId: true },
      }),
      db.driveExchange.findMany({
        where: inStudents,
        orderBy: { createdAt: 'desc' },
        take: PRE_TAKE,
        select: { id: true, fileName: true, caption: true, createdAt: true, studentId: true },
      }),
      db.chatMessage.findMany({
        where: inStudents,
        orderBy: { createdAt: 'desc' },
        take: PRE_TAKE,
        select: { id: true, body: true, fileName: true, createdAt: true, studentId: true },
      }),
    ])

    const nameOf = new Map(students.map((s) => [s.id, s.name] as const))
    const rows: SearchRow[] = []

    for (const s of students) {
      rows.push({
        id: s.id,
        title: s.name,
        sub: s.level,
        fields: [
          { label: 'نام', value: s.name },
          { label: 'ایمیل', value: s.email },
          { label: 'سطح', value: s.level },
          { label: 'یادداشت', value: s.notes },
        ],
        group: 'students',
        tab: 'students',
      })
    }
    for (const t of tasks) {
      rows.push({
        id: t.id,
        title: t.title,
        sub: nameOf.get(t.studentId) ?? null,
        fields: [
          { label: 'عنوان', value: t.title },
          { label: 'آیتم‌ها', value: t.items.length ? t.items.map((i) => i.text).join('، ') : null },
        ],
        group: 'tasks',
        tab: 'tasks',
      })
    }
    for (const s of sessions) {
      rows.push({
        id: s.id,
        title: s.topics.slice(0, 60),
        sub: nameOf.get(s.studentId) ?? null,
        at: s.date.toISOString(),
        fields: [
          { label: 'موضوعات', value: s.topics },
          { label: 'یادداشت', value: s.notes },
        ],
        group: 'sessions',
        tab: 'students',
      })
    }
    for (const d of docs) {
      rows.push({
        id: d.id,
        title: d.fileName,
        sub: nameOf.get(d.studentId) ?? null,
        at: d.createdAt.toISOString(),
        fields: [
          { label: 'نام فایل', value: d.fileName },
          { label: 'کپشن', value: d.caption },
        ],
        group: 'docs',
        tab: 'drive',
      })
    }
    for (const m of messages) {
      rows.push({
        id: m.id,
        title: (m.body || m.fileName || 'رسانه').slice(0, 60),
        sub: nameOf.get(m.studentId) ?? null,
        at: m.createdAt.toISOString(),
        fields: [{ label: 'متن', value: m.body || m.fileName }],
        group: 'messages',
        tab: 'messages',
      })
    }

    const { groups, total } = rankGroups(rows, q)
    return NextResponse.json({ ok: true, q, total, groups }, { headers: NO_STORE })
  } catch (e) {
    return errorResponse(e)
  }
}
