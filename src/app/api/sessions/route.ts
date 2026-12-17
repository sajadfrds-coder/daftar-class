import { teacherOnly, teacherContext, audit } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { parseBody, sessionWriteSchema } from '@/lib/validate'
import { db } from '@/lib/db'
import { formatJalaliLong } from '@/lib/jalali'
import { sendSessionSurvey, sendSessionConfirmation, sendTaskToTelegram, sendTelegramHtml, escapeTelegramHtml } from '@/lib/telegram'
import { getBotFeatures } from '@/lib/bot-stats'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل

const MIN = 60 * 1000

export async function POST(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const teacher = await teacherContext(request)
    // اپدیت فوق‌سنگین — قید نقشِ نوشتن: نقشِ فقط‌خواندن نمی‌تواند جلسه بسازد
    // (PATCH/DELETE همین گارد را داشتند؛ POST نداشت)
    const { canWrite } = await import('@/lib/rbac')
    if (!canWrite(teacher.role)) {
      return NextResponse.json({ error: 'نقش فقط‌خواندن اجازهٔ تغییر ندارد' }, { status: 403 })
    }
    const body = await request.json()
    // مرحلهٔ ۳۰ ممیزی — اعتبارسنجی zod (شاگرد/مدت/تاریخ) — durationMin این مسیر
    const v = parseBody(sessionWriteSchema, body)
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })
    const studentId = String(body.studentId || '')
    const durationMin = parseInt(String(body.durationMin), 10)
    const topics = String(body.topics || '').trim()
    const date = body.date ? new Date(body.date) : new Date()

    if (!studentId) return NextResponse.json({ error: 'شاگرد را انتخاب کن' }, { status: 400 })
    if (!durationMin || durationMin < 5 || durationMin > 600)
      return NextResponse.json({ error: 'مدت کلاس معتبر نیست' }, { status: 400 })
    if (!topics) return NextResponse.json({ error: 'موارد تدریس‌شده را بنویس' }, { status: 400 })
    if (isNaN(date.getTime())) return NextResponse.json({ error: 'تاریخ معتبر نیست' }, { status: 400 })

    // وضعیت جلسه: برگزار (پیش‌فرض) | لغو | جبرانی
    const validStatuses = ['held', 'canceled', 'makeup']
    const status = body.status && validStatuses.includes(String(body.status)) ? String(body.status) : 'held'

    // قلمرو استاد: شاگرد باید مالِ او باشد (الگوی همان مسیر نمرات)
    const student = await db.student.findUnique({ where: { id: studentId } })
    if (!student || (student.teacherId && student.teacherId !== teacher.id))
      return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })

    // ——— جلسهٔ جبرانی: پیوند به جلسهٔ لغوشده ———
    let makeupForId: string | null = null
    if (body.makeupForId) {
      const canceled = await db.session.findUnique({ where: { id: String(body.makeupForId) } })
      if (canceled && canceled.studentId === studentId) makeupForId = canceled.id
    }

    // ——— جلسهٔ گروهی + کنترل ظرفیت ———
    let groupId: string | null = null
    let billable = true
    if (body.groupId) {
      const group = await db.studentGroup.findUnique({ where: { id: String(body.groupId) } })
      if (!group) return NextResponse.json({ error: 'گروه پیدا نشد' }, { status: 404 })
      groupId = group.id
      if (typeof body.billable === 'boolean') billable = body.billable
      const memberCount = await db.groupMember.count({ where: { groupId: group.id } })
      if (memberCount > group.capacity)
        return NextResponse.json(
          { error: `ظرفیت گروه «${group.name}» پر است (${memberCount} از ${group.capacity})` },
          { status: 409 }
        )
    }

    // ——— تشخیص تداخل زمانی (نسخهٔ مدیریت هوشمند کلاس‌ها) ———
    // جلساتِ هم‌زمانِ همان شاگرد (و اعضای گروه) در بازهٔ ±۱ روز بررسی می‌شوند؛
    // تداخل واقعی = هم‌پوشانیِ بازهٔ [شروع، شروع+مدت) دو جلسه.
    // با body.force=true استاد می‌تواند با علم به تداخل، ثبت را تحمیل کند.
    const start = date.getTime()
    const end = start + durationMin * MIN
    const involvedStudentIds = groupId && studentId
      ? [...new Set([studentId, ...(await db.groupMember.findMany({ where: { groupId }, select: { studentId: true } })).map((m) => m.studentId)])]
      : [studentId]
    const windowStart = new Date(start - 24 * 60 * MIN)
    const windowEnd = new Date(end + 24 * 60 * MIN)
    const nearby = await db.session.findMany({
      where: {
        studentId: { in: involvedStudentIds },
        date: { gte: windowStart, lte: windowEnd },
        status: { not: 'canceled' },
      },
      include: { student: { select: { name: true } } },
    })
    const conflicts = nearby
      .filter((s) => {
        const sStart = s.date.getTime()
        const sEnd = sStart + s.durationMin * MIN
        return sStart < end && sEnd > start
      })
      .map((s) => ({
        id: s.id,
        studentName: s.student.name,
        date: s.date.toISOString(),
        durationMin: s.durationMin,
        topics: s.topics,
      }))
    if (conflicts.length > 0 && body.force !== true) {
      return NextResponse.json(
        {
          error: 'تداخل زمانی: برای این شاگرد در همین بازه کلاس دیگری ثبت شده است.',
          conflicts,
        },
        { status: 409 }
      )
    }

    const session = await db.session.create({
      data: {
        studentId,
        date,
        durationMin,
        topics,
        notes: body.notes ? String(body.notes).trim() : null,
        status,
        groupId,
        billable,
        makeupForId,
      },
    })

    void audit({
      actor: { id: teacher.id, name: teacher.name },
      action: status === 'makeup' && makeupForId ? 'session.makeup' : 'session.create',
      entity: 'session',
      entityId: session.id,
      detail: `${student.name} — ${formatJalaliLong(date)} (${durationMin} دقیقه)${groupId ? ' — کلاس گروهی' : ''}${makeupForId ? ' — جبرانی' : ''}`,
    })

    // تکلیف اختیاری همراه جلسه
    let task: { id: string; title: string; items: { id: string; text: string }[] } | null = null
    const items: string[] = Array.isArray(body.taskItems)
      ? body.taskItems.map((t: unknown) => String(t).trim()).filter(Boolean)
      : []

    if (items.length > 0) {
      const title =
        body.taskTitle && String(body.taskTitle).trim()
          ? String(body.taskTitle).trim()
          : `تکالیف جلسه ${formatJalaliLong(date)}${student ? ` — ${student.name}` : ''}`
      const dueDate = body.taskDueDate ? new Date(body.taskDueDate) : null

      const created = await db.task.create({
        data: {
          studentId,
          title,
          dueDate: dueDate && !isNaN(dueDate.getTime()) ? dueDate : null,
          items: { create: items.map((text, order) => ({ text, order })) },
        },
        include: { items: { orderBy: { order: 'asc' } } },
      })
      task = { id: created.id, title: created.title, items: created.items.map((i) => ({ id: i.id, text: i.text })) }
    }

    // ——— ربات تلگرام (۳۱/۷۸): خلاصهٔ جلسه + کارت تکلیف + نظرسنجی پایان ———
    // و (نسخهٔ ۶): جلسهٔ آینده ← کارت تایید وقت «خودکار» برای شاگرد می‌رود؛
    // بعد از تاییدِ شاگرد، کلاس در پروفایلش ثبت (confirmed) می‌شود.
    let confirmSent = false
    if (session.status !== 'canceled') {
      try {
        const features = await getBotFeatures()
        const isFuture = date.getTime() > Date.now()
        if (student?.telegramChatId) {
          if (isFuture) {
            // جلسهٔ آینده: کارت تایید خودکار
            const r = await sendSessionConfirmation(session.id).catch(() => null)
            confirmSent = Boolean(r?.ok)
          } else if (features.autoSessionSummary) {
            // خلاصهٔ جلسهٔ برگزارشده برای شاگرد (۷۸)
            void sendTelegramHtml(
              student.telegramChatId,
              [
                '<b>📓 کلاس امروز ثبت شد</b>',
                '',
                `موضوع: ${escapeTelegramHtml(topics.slice(0, 300))}`,
                `مدت: ${session.durationMin} دقیقه`,
                body.notes ? `یادداشت استاد: ${escapeTelegramHtml(String(body.notes).slice(0, 300))}` : null,
                '',
                'مرور امروز را فراموش نکن 🌻',
              ]
                .filter((x): x is string => x !== null)
                .join('\n')
            )
          }
          // کارت تکلیف همراه جلسه (با چک‌لیست/تایمر/تحویل تعاملی)
          if (task) void sendTaskToTelegram(task.id).catch(() => {})
          // نظرسنجی پایان کلاس (۳۱) — فقط جلسات برگزارشده
          // نسخهٔ ۳۲ — نظرسنجی به محض ثبتِ هر جلسهٔ برگزارشده، بی‌قید (خاموش‌کردن هر شاگرد جداگانه از ماتریس اعلان خودش است)
          if (!isFuture) void sendSessionSurvey(session.id).catch(() => {})
        }
      } catch (e) {
        console.error('session telegram hooks failed', e)
      }
    }

    void kickSync()
    return NextResponse.json({ session, task, confirmSent, conflicts })
  } catch (e) {
    console.error('POST /api/sessions error', e)
    return NextResponse.json({ error: 'ثبت جلسه ناموفق بود' }, { status: 500 })
  }
}
