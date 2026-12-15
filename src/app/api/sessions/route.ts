import { teacherOnly } from '@/lib/rbac'
import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { formatJalaliLong } from '@/lib/jalali'
import { sendSessionSurvey, sendSessionConfirmation, sendTaskToTelegram, sendTelegramHtml, escapeTelegramHtml } from '@/lib/telegram'
import { getBotFeatures } from '@/lib/bot-stats'
import { kickSync } from '@/lib/sync'  // دور ۱: سینک فوری پس از نوشتن پنل

export async function POST(request: Request) {
    // دور ۸ — دروازهٔ ورود: بدون استادِ واردشده هیچ پاسخی نمی‌رود
    const deny = await teacherOnly(request)
    if (deny) return deny
  try {
    const body = await request.json()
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

    const session = await db.session.create({
      data: {
        studentId,
        date,
        durationMin,
        topics,
        notes: body.notes ? String(body.notes).trim() : null,
        status,
      },
    })

    // تکلیف اختیاری همراه جلسه
    let task: { id: string; title: string; items: { id: string; text: string }[] } | null = null
    const items: string[] = Array.isArray(body.taskItems)
      ? body.taskItems.map((t: unknown) => String(t).trim()).filter(Boolean)
      : []

    // شاگرد یک‌بار خوانده می‌شود — قبلاً در دو مسیر جدا دوبار findUnique اجرا می‌شد
    const needStudent = items.length > 0 || session.status !== 'canceled'
    const student = needStudent ? await db.student.findUnique({ where: { id: studentId } }) : null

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
    return NextResponse.json({ session, task, confirmSent })
  } catch (e) {
    console.error('POST /api/sessions error', e)
    return NextResponse.json({ error: 'ثبت جلسه ناموفق بود' }, { status: 500 })
  }
}
