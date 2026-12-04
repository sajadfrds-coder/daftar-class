import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getTelegram, saveTelegram, getBotUsername, syncStudentChats, sendTelegramMessage } from '@/lib/telegram'

/** وضعیت ربات: تنظیم‌شده؟ کدام ربات؟ چند شاگرد وصلند؟ */
export async function GET() {
  try {
    const [tg, botUsername] = await Promise.all([getTelegram(), getBotUsername()])
    // شمارش مقاوم به خطا — قطعِ لحظه‌ای دیتابیس نباید وضعیت ربات را ۵۰۰ کند
    let connected = 0
    try {
      connected = await db.student.count({ where: { telegramChatId: { not: null }, archived: false } })
    } catch {
      connected = 0
    }
    return NextResponse.json({
      configured: Boolean(tg?.botToken),
      botValid: Boolean(botUsername),
      botUsername,
      teacherChatId: tg?.teacherChatId ?? null,
      notifySubmissions: tg?.notifySubmissions ?? true,
      notifyChecks: tg?.notifyChecks ?? true,
      connectedStudents: connected,
    })
  } catch (e) {
    console.error('GET /api/telegram error', e)
    return NextResponse.json({ error: 'خطا در دریافت وضعیت تلگرام' }, { status: 500 })
  }
}

/**
 * عملیات‌های تلگرام:
 *  - { action: 'save', botToken, notifySubmissions, notifyChecks }
 *  - { action: 'sync' }  ← اتصال شاگردها از روی /start ها + فهرست گفتگوهای ناشناس
 *  - { action: 'setTeacherChat', chatId }  ← انتخاب گفتگوی استاد
 *  - { action: 'test' }  ← پیام آزمایشی به گفتگوی استاد
 */
export async function POST(request: Request) {
  try {
    const body = await request.json()
    const action = String(body.action || '')

    if (action === 'save') {
      const botToken = String(body.botToken || '').trim()
      // شناسهٔ چنل/گروه عمومی (اختیاری)
      const channelChatId = body.channelChatId !== undefined
        ? (body.channelChatId ? String(body.channelChatId).trim() : null)
        : undefined
      // اگر فقط چنل فرستاده شده، توکن قبلی دست‌نخورده می‌ماند
      const saved = await saveTelegram({
        ...(body.botToken !== undefined ? { botToken } : {}),
        channelChatId,
        notifySubmissions: body.notifySubmissions !== undefined ? Boolean(body.notifySubmissions) : undefined,
        notifyChecks: body.notifyChecks !== undefined ? Boolean(body.notifyChecks) : undefined,
      })
      const effectiveToken = saved.botToken
      const botUsername = effectiveToken ? await getBotUsername() : null
      if (effectiveToken && !botUsername) {
        return NextResponse.json({ error: 'توکن معتبر به نظر نمی‌رسد — ربات پیدا نشد' }, { status: 400 })
      }
      return NextResponse.json({ ok: true, botUsername })
    }

    if (action === 'sync') {
      const { matched, unmatched } = await syncStudentChats()
      // فقط پیام‌های اخیرِ ناشناس برای انتخاب «گفتگوی من»
      const recent = unmatched.slice(-8).map((u) => ({ chatId: u.chatId, chatName: u.chatName, text: u.text.slice(0, 40) }))
      return NextResponse.json({ matched, unmatched: recent })
    }

    if (action === 'setTeacherChat') {
      const chatId = String(body.chatId || '').trim()
      if (!chatId) return NextResponse.json({ error: 'شناسهٔ گفتگو نامعتبر است' }, { status: 400 })
      await saveTelegram({ teacherChatId: chatId })
      return NextResponse.json({ ok: true })
    }

    if (action === 'test') {
      const tg = await getTelegram()
      if (!tg?.botToken || !tg.teacherChatId)
        return NextResponse.json({ error: 'اول ربات و گفتگوی استاد را تنظیم کن' }, { status: 400 })
      const ok = await sendTelegramMessage(tg.teacherChatId, '🔔 پیام آزمایشی دفتر کلاس — اتصال درست است.')
      if (!ok) return NextResponse.json({ error: 'ارسال پیام ناموفق بود' }, { status: 400 })
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'عملیات نامعتبر است' }, { status: 400 })
  } catch (e) {
    console.error('POST /api/telegram error', e)
    return NextResponse.json({ error: 'عملیات تلگرام ناموفق بود' }, { status: 500 })
  }
}
