import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import {
  getTelegram,
  saveTelegram,
  getBotInfo,
  setupBotMenu,
  syncStudentChats,
  sendTelegramMessageDetailed,
  bulkSendTelegram,
  normalizeChatId,
  isValidTelegramChatId,
  registerWebhook,
  removeWebhook,
  getWebhookStatus,
  getSeenChats,
  markSeenChat,
  escapeTelegramHtml,
  sendTelegramHtml,
  getChatInfo,
} from '@/lib/telegram'
import { effectivePublicBaseUrl } from '@/lib/settings'
import { getTeacherName } from '@/lib/settings'

/** وضعیت ربات: تنظیم‌شده؟ کدام ربات؟ چند شاگرد وصلند؟ وب‌هوک؟ */
export async function GET() {
  try {
    const [tg, bot] = await Promise.all([getTelegram(), getBotInfo()])
    const webhook = tg?.webhookUrl ? await getWebhookStatus() : null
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
    const seen = await getSeenChats().catch(() => [])
    return NextResponse.json({
      configured: Boolean(tg?.botToken),
      botValid: Boolean(bot),
      botUsername: bot?.username ?? null,
      botName: bot?.firstName ?? null,
      teacherChatId: tg?.teacherChatId ?? null,
      channelChatId: tg?.channelChatId ?? null,
      notifySubmissions: tg?.notifySubmissions ?? true,
      notifyChecks: tg?.notifyChecks ?? true,
      connectedStudents: connected,
      connectedParents: parentsConnected,
      webhook: webhook
        ? {
            active: webhook.active,
            url: webhook.url,
            pendingCount: webhook.pendingCount,
            lastError: webhook.lastError,
          }
        : { active: false, url: null, pendingCount: 0, lastError: null },
      seenChats: seen.slice(0, 20).map((s) => ({
        chatId: s.chatId,
        name: s.name,
        snippet: s.snippet,
        linked: s.linked ?? null,
        at: s.at,
      })),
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
 *  - { action: 'sendToStudent', studentId, role, subject, body, studentChatId?, parentChatId? }
 *        ← پیام مستقیم به شاگرد/والدِ مشخص از پروفایل (با آیدیِ فرم یا ذخیره‌شده)
 *  - { action: 'setWebhook' }  ← فعال‌سازی دریافت آنی (وب‌هوک روی آدرس عمومی)
 *  - { action: 'deleteWebhook' }  ← برگشت به حالت Poll دوره‌ای
 *  - { action: 'testStudent', studentId, role }  ← پیام آزمایشی به تلگرام شاگرد/والدِ ثبت‌شده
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
        // فقط برای نمونهٔ منتشرشدهٔ عمومی: false یعنی «ارسال دارد، Poll ندارد»
        pollEnabled: body.pollEnabled !== undefined ? Boolean(body.pollEnabled) : undefined,
      })
      const effectiveToken = saved.botToken
      const bot = effectiveToken ? await getBotInfo() : null
      if (effectiveToken && !bot) {
        return NextResponse.json({ error: 'توکن معتبر به نظر نمی‌رسد — ربات پیدا نشد' }, { status: 400 })
      }
      // با هر توکنِ تازه، منوی دستورها هم تنظیم شود (start/myid/help)
      if (effectiveToken && bot) void setupBotMenu().catch(() => {})
      return NextResponse.json({ ok: true, botUsername: bot?.username ?? null })
    }

    if (action === 'sync') {
      const { matched, unmatched } = await syncStudentChats()
      // فقط پیام‌های اخیرِ ناشناس برای انتخاب «گفتگوی من»
      const recent = unmatched.slice(-8).map((u) => ({ chatId: u.chatId, chatName: u.chatName, text: u.text.slice(0, 40) }))
      const seen = await getSeenChats().catch(() => [])
      return NextResponse.json({
        matched,
        unmatched: recent,
        seenChats: seen.slice(0, 20).map((s) => ({ chatId: s.chatId, name: s.name, snippet: s.snippet, linked: s.linked ?? null, at: s.at })),
      })
    }

    if (action === 'setTeacherChat') {
      const chatId = String(body.chatId || '').trim()
      if (!chatId) return NextResponse.json({ error: 'شناسهٔ گفتگو نامعتبر است' }, { status: 400 })
      await saveTelegram({ teacherChatId: chatId })
      // در دفترچهٔ آیدی‌ها هم برچسب بخورد تا استاد خودش را در فهرست بشناسد
      await markSeenChat(chatId, 'استاد').catch(() => {})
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

    // ——— فعال‌سازی دریافت آنی (وب‌هوک) ———
    if (action === 'setWebhook') {
      const origin = await effectivePublicBaseUrl(request)
      const r = await registerWebhook(origin)
      if (!r.ok) return NextResponse.json({ error: r.description || 'ثبت وب‌هوک ناموفق بود' }, { status: 400 })
      return NextResponse.json({ ok: true, url: r.url })
    }

    if (action === 'deleteWebhook') {
      const r = await removeWebhook()
      if (!r.ok) return NextResponse.json({ error: r.description || 'حذف وب‌هوک ناموفق بود' }, { status: 400 })
      return NextResponse.json({ ok: true })
    }

    // ——— پیام آزمایشی به تلگرام شاگرد/والدِ ثبت‌شده (تست آیدی عددی دستی) ———
    if (action === 'testStudent') {
      const studentId = String(body.studentId || '')
      const role = body.role === 'parent' ? 'parent' : 'student'
      const student = await db.student.findUnique({ where: { id: studentId } })
      if (!student) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
      // آیدی دستی از فرم (برای تستِ قبل از ذخیره) — وگرنه آیدی ذخیره‌شدهٔ شاگرد
      const override = body.chatId ? normalizeChatId(String(body.chatId)) : ''
      const chatId = override || (role === 'parent' ? student.parentChatId : student.telegramChatId)
      if (!chatId) {
        return NextResponse.json(
          { error: role === 'parent' ? 'شناسهٔ تلگرام والدین این شاگرد ثبت نشده است' : 'شناسهٔ تلگرام این شاگرد ثبت نشده است' },
          { status: 400 }
        )
      }
      if (override && !isValidTelegramChatId(override) && !override.startsWith('@')) {
        return NextResponse.json({ error: 'این متن شبیه شناسهٔ عددی تلگرام نیست' }, { status: 400 })
      }
      const label = role === 'parent' ? `والدِ ${student.name}` : student.name
      const r = await sendTelegramMessageDetailed(chatId, `🔔 پیام آزمایشی دفتر کلاس برای ${label} — اتصال درست است.`)
      if (!r.ok) return NextResponse.json({ error: r.errorFa || 'ارسال ناموفق بود' }, { status: 400 })
      return NextResponse.json({ ok: true })
    }

    // ——— پیام مستقیم به شاگرد/والد از پروفایل (آیدی فرم یا ذخیره‌شده) ———
    if (action === 'sendToStudent') {
      const studentId = String(body.studentId || '')
      const role = body.role === 'parent' ? 'parent' : body.role === 'both' ? 'both' : 'student'
      const subject = String(body.subject || '').trim()
      const text = String(body.body || '').trim()
      if (!studentId) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })
      if (!text) return NextResponse.json({ error: 'متن پیام را بنویس' }, { status: 400 })

      const tg = await getTelegram()
      if (!tg?.botToken) {
        return NextResponse.json({ error: 'اول توکن ربات تلگرام را در تنظیمات ذخیره کن' }, { status: 400 })
      }

      const student = await db.student.findUnique({ where: { id: studentId } })
      if (!student) return NextResponse.json({ error: 'شاگرد پیدا نشد' }, { status: 404 })

      // آیدی دستی از فرم (اولویت دارد — تا قبل از ذخیره هم بفرستی برسد)
      const formStudentId = body.studentChatId ? normalizeChatId(String(body.studentChatId)) : ''
      const formParentId = body.parentChatId ? normalizeChatId(String(body.parentChatId)) : ''

      const targets: { role: 'student' | 'parent'; chatId: string; label: string }[] = []
      const studentChatId = formStudentId || student.telegramChatId || ''
      const parentChatId = formParentId || student.parentChatId || ''
      if (role === 'student' || role === 'both') {
        if (studentChatId) targets.push({ role: 'student', chatId: studentChatId, label: student.name })
      }
      if (role === 'parent' || role === 'both') {
        if (parentChatId) targets.push({ role: 'parent', chatId: parentChatId, label: `والدِ ${student.name}` })
      }
      if (targets.length === 0) {
        return NextResponse.json(
          {
            error:
              role === 'parent'
                ? 'شناسهٔ تلگرام والدین این شاگرد ثبت نشده است'
                : role === 'student'
                  ? 'شناسهٔ تلگرام این شاگرد ثبت نشده است'
                  : 'نه شاگرد نه والد — شناسهٔ تلگرامی برای این شاگرد ثبت نشده',
          },
          { status: 400 }
        )
      }

      const invalid = targets.filter((x) => !isValidTelegramChatId(x.chatId) && !x.chatId.startsWith('@'))
      if (invalid.length > 0) {
        return NextResponse.json(
          { error: `این شناسه‌ها شبیه شناسهٔ تلگرام نیستند: ${invalid.map((x) => x.chatId).join('، ')}` },
          { status: 400 }
        )
      }

      const teacherName = await getTeacherName()
      const html = [
        subject ? `<b>✉️ ${escapeTelegramHtml(subject)}</b>` : '<b>✉️ پیام از استاد</b>',
        '',
        escapeTelegramHtml(text),
        '',
        `— ${escapeTelegramHtml(teacherName)}`,
      ].join('\n')

      const results: { role: string; chatId: string; ok: boolean; errorFa?: string }[] = []
      for (const target of targets) {
        const r = await sendTelegramHtml(target.chatId, html)
        results.push({ role: target.role, chatId: target.chatId, ok: r.ok, errorFa: r.errorFa })
      }
      const sent = results.filter((r) => r.ok).length
      if (sent === 0) {
        return NextResponse.json({ error: results[0]?.errorFa || 'ارسال ناموفق بود', results }, { status: 400 })
      }
      return NextResponse.json({ ok: true, sent, total: results.length, results })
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
