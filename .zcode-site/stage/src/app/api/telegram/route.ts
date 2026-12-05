import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  getTelegram,
  saveTelegram,
  getBotUsername,
  syncStudentChats,
  sendTelegramMessageDetailed,
  bulkSendTelegram,
  normalizeChatId,
  isValidTelegramChatId,
} from '@/lib/telegram'

/** وضعیت ربات: تنظیم‌شده؟ کدام ربات؟ چند شاگرد وصلند؟ */
export async function GET() {
  try {
    const [tg, botUsername] = await Promise.all([getTelegram(), getBotUsername()])
    // شمارش مقاوم به خطا — قطعِ لحظه‌ای دیتابیس نباید وضعیت ربات را ۵۰۰ کند
    // و رکوردهای قدیمی که رشتهٔ «null» دارند (باگ نسخهٔ قبل) شمرده نشوند
    let connected = 0
    let parentsConnected = 0
    try {
      connected = await db.student.count({
        where: { archived: false, AND: [{ telegramChatId: { not: null } }, { NOT: { telegramChatId: 'null' } }] },
      })
      parentsConnected = await db.student.count({
        where: { archived: false, AND: [{ parentChatId: { not: null } }, { NOT: { parentChatId: 'null' } }] },
      })
    } catch {
      connected = 0
    }
    return NextResponse.json({
      configured: Boolean(tg?.botToken),
      botValid: Boolean(botUsername),
      botUsername,
      teacherChatId: tg?.teacherChatId ?? null,
      channelChatId: tg?.channelChatId ?? null,
      notifySubmissions: tg?.notifySubmissions ?? true,
      notifyChecks: tg?.notifyChecks ?? true,
      connectedStudents: connected,
      connectedParents: parentsConnected,
    })
  } catch (e) {
    console.error('GET /api/telegram error', e)
    return NextResponse.json({ error: 'خطا در دریافت وضعیت تلگرام' }, { status: 500 })
  }
}

/**
 * عملیات‌های تلگرام:
 *  - { action: 'save', botToken?, notifySubmissions?, notifyChecks, teacherChatId?, channelChatId? }
 *  - { action: 'sync' }  ← اتصال شاگردها/والدها از روی /start ها + فهرست گفتگوهای ناشناس
 *  - { action: 'setTeacherChat', chatId }  ← انتخاب گفتگوی استاد
 *  - { action: 'test' }  ← پیام آزمایشی به گفتگوی استاد
 *  - { action: 'testChannel' }  ← پیام آزمایشی به چنل
 *  - { action: 'sendDirect', ids, subject, body }  ← ارسال مستقیم به شناسه‌های عددی
 */
export async function POST(request: Request) {
  try {
    const body = await request.json()
    const action = String(body.action || '')

    if (action === 'save') {
      const botToken = String(body.botToken || '').trim()
      // شناسهٔ چنل/گروه عمومی (اختیاری)
      const channelChatId = body.channelChatId !== undefined
        ? (body.channelChatId ? normalizeChatId(String(body.channelChatId)) : null)
        : undefined
      // شناسهٔ عددی گفتگوی خودِ استاد (اختیاری — به‌جای همگام‌سازی)
      const teacherChatId = body.teacherChatId !== undefined
        ? (body.teacherChatId ? normalizeChatId(String(body.teacherChatId)) : null)
        : undefined
      // اگر فقط چنل فرستاده شده، توکن قبلی دست‌نخورده می‌ماند
      const saved = await saveTelegram({
        ...(body.botToken !== undefined ? { botToken } : {}),
        channelChatId,
        teacherChatId,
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
      const r = await sendTelegramMessageDetailed(tg.teacherChatId, '🔔 پیام آزمایشی دفتر کلاس — اتصال درست است.')
      if (!r.ok) return NextResponse.json({ error: r.errorFa || 'ارسال پیام ناموفق بود' }, { status: 400 })
      return NextResponse.json({ ok: true })
    }

    if (action === 'testChannel') {
      const tg = await getTelegram()
      if (!tg?.botToken || !tg.channelChatId)
        return NextResponse.json({ error: 'اول شناسهٔ چنل را ذخیره کن' }, { status: 400 })
      const r = await sendTelegramMessageDetailed(tg.channelChatId, '🔔 پیام آزمایشی دفتر کلاس در چنل — اتصال درست است.')
      if (!r.ok) return NextResponse.json({ error: r.errorFa || 'ارسال به چنل ناموفق بود' }, { status: 400 })
      return NextResponse.json({ ok: true })
    }

    // ——— ارسال مستقیم به شناسه‌های عددی تلگرام ———
    if (action === 'sendDirect') {
      const subject = String(body.subject || '').trim()
      const text = String(body.body || '').trim()
      if (!subject || !text) {
        return NextResponse.json({ error: 'موضوع و متن پیام را بنویس' }, { status: 400 })
      }
      const tg = await getTelegram()
      if (!tg?.botToken) {
        return NextResponse.json({ error: 'اول توکن ربات تلگرام را در تنظیمات ذخیره کن' }, { status: 400 })
      }

      // ورودی: آرایه یا متن چندخطی/با ویرگول
      const raw: string[] = Array.isArray(body.ids)
        ? body.ids.map((x: unknown) => String(x))
        : String(body.ids || '').split(/[\n,،\s]+/)
      const ids: string[] = [...new Set(raw.map(normalizeChatId).filter(Boolean))]
      if (ids.length === 0) {
        return NextResponse.json({ error: 'حداقل یک شناسهٔ عددی بنویس' }, { status: 400 })
      }
      if (ids.length > 50) {
        return NextResponse.json({ error: 'در هر نوبت حداکثر ۵۰ شناسه — برای بیشتر، چند بار بفرست' }, { status: 400 })
      }
      const invalid = ids.filter((id) => !isValidTelegramChatId(id) && !id.startsWith('@'))
      if (invalid.length > 0) {
        return NextResponse.json(
          { error: `این شناسه‌ها شبیه شناسهٔ تلگرام نیستند: ${invalid.join('، ')}` },
          { status: 400 }
        )
      }

      const message = `✉️ ${subject}\n\n${text}`
      const results = await bulkSendTelegram(ids, message)
      const sentCount = results.filter((r) => r.ok).length
      return NextResponse.json({
        ok: true,
        total: results.length,
        sent: sentCount,
        failed: results.length - sentCount,
        results: results.map((r) => ({ chatId: r.chatId, ok: r.ok, errorFa: r.errorFa })),
      })
    }

    return NextResponse.json({ error: 'عملیات نامعتبر است' }, { status: 400 })
  } catch (e) {
    console.error('POST /api/telegram error', e)
    return NextResponse.json({ error: 'عملیات تلگرام ناموفق بود' }, { status: 500 })
  }
}
