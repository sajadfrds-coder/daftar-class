'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, CheckCheck, ChevronUp, CornerUpLeft, Inbox, Loader2, Mic, Paperclip, Send, Square, TicketPlus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { faDigits } from '@/lib/jalali'
import { youtubeVideoIds } from '@/lib/youtube'
import { ChatAttachment, ChatLinkify, YouTubeInline } from '@/components/teacher/chat-dialog'
import { useVoiceRecorder } from '@/components/messages/use-voice-recorder'
import { attachLabel } from '@/lib/chat-attachment-core'
import { voiceTickLabel } from '@/lib/chat-voice-core'
import { formatBytes, webUploadFileError } from '@/lib/drive-bulk-core'

/**
 * ————————————————————————————————————————————————
 *  میز کار پیام‌رسانی فوق‌قوی (دور ۷۰)
 * ————————————————————————————————————————————————
 *
 *  گفتگوهای استاد↔شاگرد روی همان رشتهٔ ChatMessage تلگرام/وب، با:
 *   • اینباکس گفتگوها + شمارندهٔ نخوانده (همان /api/chat)
 *   • ریپلای تو در تو: پاسخ به هر پیام با زمینهٔ نقل‌قولی (replyToId)
 *   • رسید ✓ (فرستاده شد) / ✓✓ (شاگرد دید) — readByStudent
 *   • اولویت پیام: کم / معمولی / مهم / فوری — با برچسب رنگی روی حباب
 *   • فیلتر تیکت: گفتگو به تفکیک تیکت‌های شاگرد (ticketId)
 *   • تبدیل پیام شاگرد به تیکت (ماتریس فوریت×اهمیت) بدون خروج از صفحه
 *   • به‌روزرسانی زندهٔ ۵ ثانیه‌ای (polling سبک مثل چت تلگرامی)
 *
 *  دور ۸۶ — پیام‌رسانِ پیوست‌دار:
 *   • ارسالِ فایل داخلِ خودِ گفتگو (📎) — همان خطِ لولهٔ ارسالِ سند: درایوی
 *     استاد + آینهٔ درایوِ شاگرد + تلگرام + دفتر کل؛ پیامِ چت با همان فایل
 *     (POST /api/messages/send-file — multipart، مرزِ ۲۵MB + deny-list)
 *   • حبابِ پیوست: پیش‌نمایشِ عکس، پخش‌کنندهٔ صدا/ویدیو، کارتِ فایل —
 *     شاملِ رسانه‌های قدیمیِ تلگرام (ChatAttachment + /api/messages/file)
 *
 *  دور ۸۹ — پیام صوتی:
 *   • دکمهٔ 🎙 «ویس» کنارِ «فایل» — ضبطِ مستقیم با میکروفون (useVoiceRecorder)
 *   • سقفِ ۳ دقیقه با توقفِ خودکار، شمارندهٔ فارسی «۱:۵۹»، لغوِ دورریز
 *   • خروجیِ ضبط دقیقاً پیوستِ دور ۸۶ است (File) — همان مرزِ ۲۵MB و همان
 *     لوله: درایو + تلگرام + دفتر کل + حبابِ پخش‌کننده؛ ویس فقط برای همان
 *     گفتگو می‌نشیند که در آن شروع شده (تعویضِ شاگرد = دورریزِ خودکار)
 *
 *  APIها: GET /api/chat (اینباکس) · GET /api/messages/list (رشته) ·
 *         POST /api/messages/send (متن) · POST /api/messages/send-file (پیوست) ·
 *         POST /api/tickets/messages (تیکت)
 */

const POLL_MS = 5000

interface Msg {
  id: string
  sender: 'student' | 'teacher' | string
  body: string
  kind?: string
  fileName?: string | null
  /** دور ۸۶ — کلیدِ ذخیرهٔ پیوست (drv-… یا hex.ext) — null یعنی بدون فایل */
  fileId?: string | null
  /** دور ۸۶ — MIME واقعیِ پیوست (تصمیمِ رندر — مقدم بر kind) */
  mime?: string | null
  priority?: string | null
  status?: string | null
  ticketId?: string | null
  replyToId?: string | null
  replyTo?: { id: string; sender: string; body: string; kind: string } | null
  readByTeacher?: boolean
  readByStudent?: boolean
  delivered?: boolean
  at: string
}

interface InboxItem {
  studentId: string
  name: string
  level: string | null
  lastSender: string
  lastBody: string
  lastKind: string
  lastAt: string
  unread: number
}

interface TicketLite {
  id: string
  subject: string
  priority: string
  status: string
  studentId: string | null
}

/** گزینه‌های تیکت — هم‌ارزشِ هستهٔ lib/tickets (نسخهٔ ۵۶) */
const TICKET_SUBJECTS: { key: string; label: string }[] = [
  { key: 'class', label: '📅 وقف/برنامه کلاس' },
  { key: 'homework', label: '📚 تکلیف و تمرین' },
  { key: 'finance', label: '💳 مالی و شهریه' },
  { key: 'technical', label: '🔧 مشکل فنی' },
  { key: 'suggestion', label: '💡 پیشنهاد و ایده' },
  { key: 'other', label: '💬 موضوع دیگر' },
]
const TICKET_URGENCY: { key: string; label: string }[] = [
  { key: 'low', label: 'آنی نیست' },
  { key: 'normal', label: 'این هفته' },
  { key: 'high', label: 'امروز/فردا' },
  { key: 'urgent', label: 'همین الان!' },
]
const TICKET_IMPORTANCE: { key: string; label: string }[] = [
  { key: 'low', label: 'کم' },
  { key: 'medium', label: 'متوسط' },
  { key: 'high', label: 'زیاد' },
]

const PRIORITY_CHIPS: { key: 'low' | 'normal' | 'high' | 'urgent'; label: string; cls: string }[] = [
  { key: 'low', label: '🟢 کم', cls: 'data-[on=true]:bg-emerald-500/15 data-[on=true]:text-emerald-600 dark:data-[on=true]:text-emerald-400 data-[on=true]:border-emerald-500/40' },
  { key: 'normal', label: '⚙️ معمولی', cls: 'data-[on=true]:bg-primary/15 data-[on=true]:text-primary data-[on=true]:border-primary/40' },
  { key: 'high', label: '🟠 مهم', cls: 'data-[on=true]:bg-amber-500/15 data-[on=true]:text-amber-600 dark:data-[on=true]:text-amber-400 data-[on=true]:border-amber-500/40' },
  { key: 'urgent', label: '🔴 فوری', cls: 'data-[on=true]:bg-rose-500/15 data-[on=true]:text-rose-600 dark:data-[on=true]:text-rose-400 data-[on=true]:border-rose-500/40' },
]

function prioBadge(p?: string | null) {
  if (!p || p === 'normal') return null
  const map: Record<string, { label: string; cls: string }> = {
    low: { label: '🟢 کم', cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
    high: { label: '🟠 مهم', cls: 'bg-amber-500/10 text-amber-600 dark:text-amber-400' },
    urgent: { label: '🔴 فوری', cls: 'bg-rose-500/10 text-rose-600 dark:text-rose-400' },
  }
  const it = map[p]
  if (!it) return null
  return <span className={cn('inline-block rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none', it.cls)}>{it.label}</span>
}

function timeFa(iso: string) {
  try {
    return new Date(iso).toLocaleString('fa-IR', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
  } catch {
    return ''
  }
}

/** حباب یک پیام: پیوست + نقل‌قول ریپلای + متن/یوتیوب + برچسب‌ها + رسید ✓/✓✓ */
function MsgBubble({
  m,
  onReply,
  onTicket,
}: {
  m: Msg
  onReply: (m: Msg) => void
  onTicket: (m: Msg) => void
}) {
  const mine = m.sender === 'teacher'
  const ytIds = youtubeVideoIds(m.body)
  const quoted = m.replyTo && (m.replyTo.body || m.replyTo.kind !== 'text')
  return (
    <div className={cn('flex gap-1.5 group', mine ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'relative rounded-2xl px-3.5 py-2 text-sm leading-6 whitespace-pre-wrap break-words shadow-sm max-w-[82%]',
          mine ? 'bg-primary text-primary-foreground rounded-tl-sm' : 'bg-muted border rounded-tr-sm',
          // دور ۸۶ — حبابِ پیوست‌دار هم عریض‌تر تا پیش‌نمایش/کارت جا بگیرد
          (ytIds.length > 0 || m.fileId) && 'max-w-[95%]',
          m.priority === 'urgent' && 'ring-1 ring-rose-500/50',
          m.priority === 'high' && 'ring-1 ring-amber-500/40',
        )}
      >
        {/* زمینهٔ ریپلای — مثل تلگرام: نقل‌قول کوتاه از پیام مبنا */}
        {quoted && (
          <div
            dir="auto"
            className={cn(
              'mb-1.5 rounded-lg border-r-[3px] pr-2 py-1 text-[11px] leading-5',
              mine ? 'border-primary-foreground/50 bg-primary-foreground/10 text-primary-foreground/85' : 'border-primary/50 bg-primary/5 text-muted-foreground',
            )}
          >
            {m.replyTo?.kind === 'text' && m.replyTo?.body
              ? m.replyTo.body.slice(0, 90) + (m.replyTo.body.length > 90 ? '…' : '')
              : '📎 رسانه'}
          </div>
        )}
        {/* دور ۸۶ — پیوستِ گفتگو: پیش‌نمایشِ عکس / پخش‌کنندهٔ صدا و ویدیو / کارتِ فایل */}
        {m.fileId ? <ChatAttachment msg={m} /> : null}
        {/* متن — فقط اگر هست (پیوستِ بی‌کپشن فقط کارت دارد)؛ رسانهٔ بدونِ
            فایل برچسبِ جنسش را می‌گیرد (📷 عکس، 🎙 ویس، …) */}
        {m.body ? (
          <ChatLinkify text={m.body} />
        ) : m.fileId ? null : m.kind && m.kind !== 'text' ? (
          <span className="text-xs opacity-80">{attachLabel(m.kind)}</span>
        ) : null}
        {ytIds.length > 0 && <YouTubeInline ids={ytIds} />}
        <div className={cn('mt-1 flex items-center gap-1.5 flex-wrap text-[10px]', mine ? 'text-primary-foreground/70' : 'text-muted-foreground')}>
          <span>{timeFa(m.at)}</span>
          {prioBadge(m.priority)}
          {m.ticketId && <span className="inline-block rounded-full bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-violet-600 dark:text-violet-400">🎫 تیکت</span>}
          {mine && (m.readByStudent ? (
            <span className="inline-flex items-center gap-0.5" title="شاگرد دید">
              <CheckCheck className="w-3.5 h-3.5" />
            </span>
          ) : (
            <span className="inline-flex items-center gap-0.5 opacity-80" title="فرستاده شد">
              <Check className="w-3 h-3" />
            </span>
          ))}
        </div>
      </div>
      {/* عمل‌های پیام — با هاور دیده می‌شوند؛ روی لمس همیشه‌نمایان */}
      <div className={cn('self-end flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0', 'max-md:opacity-60')}>
        <button
          type="button"
          onClick={() => onReply(m)}
          className="w-7 h-7 rounded-lg border flex items-center justify-center text-muted-foreground hover:bg-accent"
          title="پاسخ به این پیام"
          aria-label="پاسخ به این پیام"
        >
          <CornerUpLeft className="w-3.5 h-3.5" />
        </button>
        {m.sender === 'student' && (
          <button
            type="button"
            onClick={() => onTicket(m)}
            className="w-7 h-7 rounded-lg border flex items-center justify-center text-muted-foreground hover:bg-accent"
            title="تبدیل به تیکت"
            aria-label="تبدیل به تیکت"
          >
            <TicketPlus className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  )
}

export default function ChatInterface({ className }: { className?: string }) {
  const [inbox, setInbox] = useState<InboxItem[]>([])
  const [studentId, setStudentId] = useState<string | null>(null)
  const [studentName, setStudentName] = useState('')
  const [messages, setMessages] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [priority, setPriority] = useState<'low' | 'normal' | 'high' | 'urgent'>('normal')
  const [replyTo, setReplyTo] = useState<Msg | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [ticketFilter, setTicketFilter] = useState<string | null>(null)
  const [tickets, setTickets] = useState<TicketLite[]>([])
  // دیالوگ «تبدیل به تیکت» — پیامِ در حال تبدیل
  const [ticketSrc, setTicketSrc] = useState<Msg | null>(null)
  const [tSubject, setTSubject] = useState('class')
  const [tUrgency, setTUrgency] = useState('normal')
  const [tImportance, setTImportance] = useState('medium')
  const [tBusy, setTBusy] = useState(false)
  const [tErr, setTErr] = useState<string | null>(null)
  // دور ۸۶ — پیوستِ در جریان (فایلِ انتخاب‌شدهٔ استاد)
  const [attach, setAttach] = useState<File | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // دور ۸۹ — ضبطِ پیام صوتی: خروجیِ File مثل پیوستِ دستیِ دور ۸۶ می‌نشیند؛
  // ضبط فقط برای همان گفتگو معتبر است که در آن شروع شده (voiceForRef)
  const voiceForRef = useRef<string | null>(null)
  const voice = useVoiceRecorder({
    onReady: (f) => {
      if (!studentId || (voiceForRef.current && voiceForRef.current !== studentId)) {
        setErr('ضبط برای گفتگوی دیگری بود — در همین گفتگو دوباره ضبط کن')
        return
      }
      const fileErr = webUploadFileError(f.name, f.size)
      if (fileErr) {
        setErr(fileErr)
        return
      }
      setErr(null)
      setAttach(f)
    },
  })

  const endRef = useRef<HTMLDivElement>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const scrollPrev = useRef(0)

  const studentTickets = useMemo(
    () => tickets.filter((t) => t.studentId === studentId),
    [tickets, studentId]
  )

  // ——— اینباکس گفتگوها (همان منبع تب پیام‌ها/ربات) ———
  const loadInbox = useCallback(async () => {
    try {
      const r = await fetch('/api/chat', { cache: 'no-store' })
      const j = await r.json()
      if (r.ok) setInbox(j.inbox || [])
    } catch {
      /* رفرش بعدی */
    }
  }, [])

  // ——— رشتهٔ گفتگو: cursor برای قدیمی‌ترها + فیلتر تیکت ———
  const loadThread = useCallback(
    async (opts: { cursor?: string | null } = {}) => {
      if (!studentId) return
      const qs = new URLSearchParams({ studentId, limit: '40' })
      if (opts.cursor) qs.set('cursor', opts.cursor)
      if (ticketFilter) qs.set('ticketId', ticketFilter)
      try {
        const r = await fetch(`/api/messages/list?${qs.toString()}`, { cache: 'no-store' })
        const j = await r.json()
        if (!r.ok) {
          setErr(j.error || 'بارگذاری پیام‌ها ناموفق بود')
          return
        }
        setNextCursor(j.nextCursor || null)
        if (opts.cursor) {
          // صفحهٔ قدیمی‌تر — بالای فهرست فعلی می‌نشیند
          setMessages((cur) => [...(j.messages || []), ...cur])
        } else {
          setMessages(j.messages || [])
        }
      } catch {
        setErr('ارتباط برقرار نشد — رفرش بعدی')
      }
    },
    [studentId, ticketFilter]
  )

  // ——— انتخاب شاگرد: بازنشانی و بارگذاری ———
  const pickStudent = useCallback(
    (it: { studentId: string; name: string }) => {
      setStudentId(it.studentId)
      setStudentName(it.name)
      setReplyTo(null)
      setAttach(null)
      // دور ۸۹ — ضبطِ در جریان مالِ گفتگوی قبلی است؛ دورریز و ریستِ قفلِ گفتگو
      voice.cancel()
      voiceForRef.current = null
      setTicketFilter(null)
      setErr(null)
      setLoading(true)
      setTicketSrc(null)
      setMessages([])
      setNextCursor(null)
      void (async () => {
        await loadThread()
        setLoading(false)
      })()
    },
    [loadThread, voice.cancel]
  )

  // بارگذاری اولیهٔ اینباکس + تیکت‌ها
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- فراخوانی بارگیرهای اولیه هنگام باز شدن تب پیام‌ها؛ state فقط پس از پاسخ شبکه تغییر می‌کند
    void loadInbox()
    void (async () => {
      try {
        const r = await fetch('/api/tickets?status=all', { cache: 'no-store' })
        if (r.ok) {
          const j = await r.json()
          setTickets(j.items || [])
        }
      } catch {
        /* اختیاری */
      }
    })()
  }, [loadInbox])

  // به‌روزرسانی زندهٔ ۵ ثانیه‌ای: رشتهٔ فعال + اینباکس (سبک است)
  useEffect(() => {
    if (!studentId) return
    const iv = setInterval(() => {
      void loadThread()
    }, POLL_MS)
    return () => clearInterval(iv)
  }, [studentId, loadThread])

  // اسکرول به پایین با پیام تازه (فقط وقتی پایین بوده)
  useEffect(() => {
    const box = endRef.current?.parentElement
    if (!box) return
    const nearBottom = box.scrollHeight - scrollPrev.current < box.clientHeight + 160
    if (nearBottom || scrollPrev.current === 0) endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  const onScrollTrack = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    scrollPrev.current = (e.target as HTMLDivElement).scrollTop
  }, [])

  // ——— دور ۸۶ — انتخابِ پیوست: مرزِ همان دور ۸۲ (۲۵MB + deny-list)، سمتِ مرورگر ———
  const pickAttach = useCallback((f: File | null) => {
    if (!f) return
    const fileErr = webUploadFileError(f.name || '', f.size)
    if (fileErr) {
      setErr(fileErr)
      setAttach(null)
      return
    }
    setErr(null)
    setAttach(f)
  }, [])

  // ——— ارسال پیام (متن یا پیوست — دور ۸۶) ———
  const send = useCallback(async () => {
    if (!studentId || busy) return
    const body = text.trim()
    if (!body && !attach) return
    setBusy(true)
    setErr(null)
    try {
      // دور ۸۶ — پیوست: همان خطِ لولهٔ ارسالِ سند — درایو + آینه + تلگرام + دفتر کل
      if (attach) {
        const fd = new FormData()
        fd.append('studentId', studentId)
        fd.append('file', attach)
        if (body) fd.append('body', body)
        if (replyTo?.id) fd.append('replyToId', replyTo.id)
        fd.append('priority', priority)
        const r = await fetch('/api/messages/send-file', { method: 'POST', body: fd })
        const j = await r.json()
        if (!r.ok) {
          setErr(j.error || 'ارسال فایل ناموفق بود')
          return
        }
        // فایل رفت (درایو + تلگرام + دفتر کل) — پیامِ چت اگر ثبت شد همین‌جا؛
        // وگرنه رفرشِ رشته خودش می‌آورد
        if (j.message) setMessages((ms) => [...ms, j.message])
        else await loadThread()
        setText('')
        setAttach(null)
        setReplyTo(null)
        return
      }
      const r = await fetch('/api/messages/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId,
          body,
          replyToId: replyTo?.id || null,
          priority,
        }),
      })
      const j = await r.json()
      if (!r.ok) {
        setErr(j.error || 'ارسال ناموفق بود')
        return
      }
      setMessages((ms) => [...ms, j.message])
      setText('')
      setReplyTo(null)
      // اعلان تلگرامی شاگرد رفت؟ نشانِ ✓✓ بعداً با poll می‌آید
    } catch {
      setErr('ارتباط برقرار نشد — دوباره تلاش کن')
    } finally {
      setBusy(false)
    }
  }, [studentId, text, busy, replyTo, priority, attach, loadThread])

  // ——— قدیمی‌ترها ———
  const loadOlder = useCallback(async () => {
    if (!nextCursor || loadingOlder) return
    setLoadingOlder(true)
    try {
      if (topRef.current) {
        const box = topRef.current.parentElement
        if (box) scrollPrev.current = box.scrollHeight - box.scrollTop
      }
      await loadThread({ cursor: nextCursor })
    } finally {
      setLoadingOlder(false)
    }
  }, [nextCursor, loadingOlder, loadThread])

  // ——— تبدیل پیام به تیکت ———
  const createTicketFromMsg = useCallback(async () => {
    if (!ticketSrc || !studentId || tBusy) return
    setTBusy(true)
    setTErr(null)
    try {
      const r = await fetch('/api/tickets/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          studentId,
          subject: tSubject,
          urgency: tUrgency,
          importance: tImportance,
          message: ticketSrc.body || '(رسانه)',
          fromMessageId: ticketSrc.id,
        }),
      })
      const j = await r.json()
      if (!r.ok) {
        setTErr(j.error || 'ساخت تیکت ناموفق بود')
        return
      }
      // تیکت تازه در فهرست/فیلترها بیاید و پیام مبنا مُهر 🎫 بگیرد
      if (j.ticket) setTickets((cur) => [j.ticket, ...cur])
      setMessages((cur) => cur.map((m) => (m.id === ticketSrc.id ? { ...m, ticketId: j.ticket.id } : m)))
      setTicketSrc(null)
    } catch {
      setTErr('ارتباط برقرار نشد — دوباره تلاش کن')
    } finally {
      setTBusy(false)
    }
  }, [ticketSrc, studentId, tBusy, tSubject, tUrgency, tImportance])

  const selected = studentId ? inbox.find((i) => i.studentId === studentId) : null

  return (
    <div dir="rtl" className={cn('grid gap-4 md:grid-cols-[280px_1fr] items-start', className)}>
      {/* ——— ستون اینباکس ——— */}
      <div className="rounded-xl border bg-card">
        <div className="flex items-center gap-2 px-3.5 py-3 border-b">
          <Inbox className="w-4 h-4 text-primary" />
          <p className="text-sm font-semibold">گفتگوها</p>
          {inbox.length > 0 && (
            <Badge variant="secondary" className="font-normal">
              {faDigits(inbox.length)}
            </Badge>
          )}
        </div>
        <div className="max-h-[68vh] overflow-y-auto p-1.5 space-y-1">
          {inbox.length === 0 && (
            <p className="text-center text-xs text-muted-foreground py-8">
              هنوز گفتگویی ثبت نشده — وقتی شاگردی پیام بدهد اینجا می‌آید.
            </p>
          )}
          {inbox.map((it) => (
            <button
              key={it.studentId}
              type="button"
              onClick={() => pickStudent(it)}
              className={cn(
                'w-full text-right rounded-lg px-2.5 py-2 transition-colors',
                studentId === it.studentId ? 'bg-primary/10 border border-primary/30' : 'hover:bg-accent border border-transparent',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium truncate">{it.name}</span>
                {it.unread > 0 && (
                  <span className="min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                    {faDigits(it.unread)}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground truncate mt-0.5" dir="auto">
                {it.lastKind === 'text' && it.lastBody ? it.lastBody : '📎 رسانه'}
              </p>
              <p className="text-[10px] text-muted-foreground/70 mt-0.5">{timeFa(it.lastAt)}</p>
            </button>
          ))}
        </div>
      </div>

      {/* ——— ستون گفتگو ——— */}
      <div className="rounded-xl border bg-card min-h-[60vh] flex flex-col">
        {!studentId ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 py-16 text-muted-foreground">
            <Inbox className="w-8 h-8 opacity-40" />
            <p className="text-sm">یک گفتگو را از فهرست باز کن</p>
            <p className="text-xs opacity-70">ریپلای تو در تو · اولویت · فیلتر تیکت · پیوست 📎 · رسید ✓✓</p>
          </div>
        ) : (
          <>
            {/* سربرگ: نام شاگرد + فیلتر تیکت */}
            <div className="px-3.5 py-2.5 border-b space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold truncate">
                  💬 گفتگو با {selected?.name || studentName}
                  {selected?.level ? <span className="text-xs text-muted-foreground font-normal"> · {selected.level}</span> : null}
                </p>
                <span className="text-[10px] text-muted-foreground shrink-0">به‌روزرسانی هر {faDigits(POLL_MS / 1000)} ثانیه</span>
              </div>
              {/* چیپ‌های فیلتر تیکت — «همه» + تیکت‌های همین شاگرد */}
              {studentTickets.length > 0 && (
                <div className="flex gap-1.5 overflow-x-auto scrollbar-none">
                  <button
                    type="button"
                    onClick={() => {
                      setTicketFilter(null)
                      setLoading(true)
                      void loadThread().then(() => setLoading(false))
                    }}
                    data-on={ticketFilter === null}
                    className={cn(
                      'shrink-0 rounded-full border px-2.5 py-1 text-[11px] transition-colors',
                      ticketFilter === null ? 'bg-primary/15 border-primary/40 text-primary' : 'text-muted-foreground hover:bg-accent',
                    )}
                  >
                    همهٔ پیام‌ها
                  </button>
                  {studentTickets.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setTicketFilter(t.id)
                        setLoading(true)
                        void loadThread().then(() => setLoading(false))
                      }}
                      data-on={ticketFilter === t.id}
                      className={cn(
                        'shrink-0 rounded-full border px-2.5 py-1 text-[11px] transition-colors',
                        ticketFilter === t.id ? 'bg-violet-500/15 border-violet-500/40 text-violet-600 dark:text-violet-400' : 'text-muted-foreground hover:bg-accent',
                      )}
                    >
                      🎫 {TICKET_SUBJECTS.find((s) => s.key === t.subject)?.label || t.subject} · {t.priority}
                      {t.status !== 'closed' ? '' : ' · بسته'}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* رشتهٔ پیام‌ها */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5 max-h-[52vh]" onScroll={onScrollTrack}>
              <div ref={topRef} />
              {nextCursor && (
                <div className="flex justify-center pb-1">
                  <Button size="sm" variant="outline" onClick={loadOlder} disabled={loadingOlder} className="gap-1.5 text-xs">
                    {loadingOlder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ChevronUp className="w-3.5 h-3.5" />}
                    پیام‌های قدیمی‌تر
                  </Button>
                </div>
              )}
              {loading ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                </div>
              ) : messages.length === 0 ? (
                <p className="text-center text-sm text-muted-foreground py-8">
                  {ticketFilter ? 'پیامی در این تیکت ثبت نشده.' : 'هنوز پیامی نیست — اولین پیام را بفرست 👋'}
                </p>
              ) : (
                messages.map((m) => <MsgBubble key={m.id} m={m} onReply={setReplyTo} onTicket={(x) => {
                  setTicketSrc(x)
                  setTSubject('class')
                  setTUrgency('normal')
                  setTImportance('medium')
                  setTErr(null)
                }} />)
              )}
              <div ref={endRef} />
            </div>

            {/* پاسخِ در جریان (نقل‌قول) */}
            {replyTo && (
              <div className="mx-3 mt-2 rounded-lg border-r-[3px] border-primary/60 bg-primary/5 px-2.5 py-1.5 flex items-start justify-between gap-2">
                <p className="text-[11px] leading-5 text-muted-foreground" dir="auto">
                  <span className="font-medium">در جواب {replyTo.sender === 'teacher' ? 'پیام خودت' : 'پیام شاگرد'}:</span>{' '}
                  {replyTo.kind === 'text' && replyTo.body ? replyTo.body.slice(0, 90) + (replyTo.body.length > 90 ? '…' : '') : '📎 رسانه'}
                </p>
                <button type="button" onClick={() => setReplyTo(null)} className="text-muted-foreground hover:text-foreground shrink-0" aria-label="لغو پاسخ">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* دور ۸۶ — پیوستِ در جریان: نام + حجم + حذف */}
            {attach && (
              <div className="mx-3 mt-2 rounded-lg border border-primary/40 bg-primary/5 px-2.5 py-1.5 flex items-center justify-between gap-2">
                <p className="text-[11px] leading-5 text-muted-foreground min-w-0 truncate" dir="auto">
                  📎 <span className="font-medium">{attach.name}</span>
                  <span className="opacity-70"> · {formatBytes(attach.size)}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setAttach(null)}
                  className="text-muted-foreground hover:text-foreground shrink-0"
                  aria-label="حذف پیوست"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* دور ۸۹ — نوارِ ضبط: نقطهٔ چشمک‌زن + شمارندهٔ فارسی + پایان/لغو */}
            {voice.recording && (
              <div className="mx-3 mt-2 rounded-lg border border-rose-400/60 bg-rose-500/5 px-2.5 py-1.5 flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-60" />
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500" />
                </span>
                <p className="text-[11px] leading-5 text-rose-600 dark:text-rose-400 flex-1 min-w-0">
                  در حال ضبط… <span className="font-mono">{voiceTickLabel(voice.elapsedMs)}</span>
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={voice.stop}
                  className="gap-1 h-7 text-[11px] border-rose-300 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 shrink-0"
                  title="پایان ضبط و پیوست به پیام"
                >
                  <Square className="w-3 h-3" />
                  پایان و پیوست
                </Button>
                <button
                  type="button"
                  onClick={voice.cancel}
                  className="text-muted-foreground hover:text-foreground shrink-0"
                  aria-label="لغو ضبط"
                  title="لغو ضبط"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* نویسنده: اولویت + متن + ارسال */}
            <div className="p-3 space-y-2 border-t">
              <div className="flex items-center gap-1.5 flex-wrap">
                {PRIORITY_CHIPS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    data-on={priority === p.key}
                    onClick={() => setPriority(p.key)}
                    className={cn('rounded-full border px-2.5 py-1 text-[11px] transition-colors text-muted-foreground hover:bg-accent', p.cls)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <Textarea
                id="messages-chat-input"
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={2}
                maxLength={2000}
                placeholder="پیامت را بنویس… (لینک یوتیوب همین‌جا پخش می‌شود — با دکمهٔ «فایل» پیوست هم بفرست)"
                className="text-sm"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault()
                    void send()
                  }
                }}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-muted-foreground">
                  {err || voice.error ? (
                    <span className="text-destructive">{err || voice.error}</span>
                  ) : (
                    'Ctrl+Enter برای ارسال · ✓ فرستاده شد · ✓✓ شاگرد دید'
                  )}
                </span>
                <div className="flex items-center gap-1.5">
                  {/* دور ۸۶ — پیوستِ گفتگو: در درایو، تلگرام و گفتگو می‌نشیند */}
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    accept=".jpg,.jpeg,.png,.webp,.heic,.gif,.pdf,.mp3,.m4a,.ogg,.wav,.mp4,.webm,.txt,.docx,.xlsx,.zip"
                    onChange={(e) => {
                      pickAttach(e.target.files?.[0] || null)
                      e.target.value = '' // انتخابِ دوبارهٔ همین فایل ممکن بماند
                    }}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busy || voice.recording}
                    className="gap-1.5"
                    title="ارسال فایل — در درایو، تلگرام و گفتگو می‌نشیند"
                  >
                    <Paperclip className="w-4 h-4" />
                    فایل
                  </Button>
                  {/* دور ۸۹ — ضبطِ پیام صوتی: مثل تلگرام؛ بعد از پایان با «ارسال» می‌رود */}
                  {voice.supported && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        voiceForRef.current = studentId
                        void voice.start()
                      }}
                      disabled={busy || voice.recording}
                      className="gap-1.5"
                      title="ضبط پیام صوتی — تا ۳ دقیقه؛ بعد از پایان با «ارسال» می‌رود"
                      aria-label="ضبط پیام صوتی"
                    >
                      <Mic className="w-4 h-4" />
                      ویس
                    </Button>
                  )}
                  <Button size="sm" id="messages-chat-send" onClick={send} disabled={busy || voice.recording || (!text.trim() && !attach)} className="gap-1.5">
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    ارسال
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* ——— دیالوگ «تبدیل پیام به تیکت» ——— */}
      {ticketSrc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-xl border bg-card p-4 space-y-3 shadow-lg">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold flex items-center gap-1.5">
                <TicketPlus className="w-4 h-4 text-primary" />
                تبدیل پیام به تیکت
              </p>
              <button type="button" onClick={() => setTicketSrc(null)} className="text-muted-foreground hover:text-foreground" aria-label="بستن">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-muted-foreground rounded-lg bg-muted px-2.5 py-2 leading-5" dir="auto">
              {ticketSrc.kind === 'text' && ticketSrc.body ? ticketSrc.body.slice(0, 140) + (ticketSrc.body.length > 140 ? '…' : '') : '📎 رسانه'}
            </p>
            <div className="space-y-2.5">
              <div>
                <p className="text-xs font-medium mb-1">موضوع</p>
                <div className="flex flex-wrap gap-1.5">
                  {TICKET_SUBJECTS.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setTSubject(s.key)}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-[11px] transition-colors',
                        tSubject === s.key ? 'bg-primary/15 border-primary/40 text-primary' : 'text-muted-foreground hover:bg-accent',
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-medium mb-1">فوریت</p>
                <div className="flex flex-wrap gap-1.5">
                  {TICKET_URGENCY.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setTUrgency(s.key)}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-[11px] transition-colors',
                        tUrgency === s.key ? 'bg-primary/15 border-primary/40 text-primary' : 'text-muted-foreground hover:bg-accent',
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-medium mb-1">اهمیت</p>
                <div className="flex flex-wrap gap-1.5">
                  {TICKET_IMPORTANCE.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setTImportance(s.key)}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-[11px] transition-colors',
                        tImportance === s.key ? 'bg-primary/15 border-primary/40 text-primary' : 'text-muted-foreground hover:bg-accent',
                      )}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <p className="text-[10px] text-muted-foreground">
              اولویت از ماتریس فوریت × اهمیت محاسبه می‌شود (P1..P4) و پیام به رشتهٔ گفتگوی تیکت وصل می‌ماند.
            </p>
            {tErr && <p className="text-xs text-destructive">{tErr}</p>}
            <div className="flex items-center justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setTicketSrc(null)} disabled={tBusy}>
                بی‌خیال
              </Button>
              <Button size="sm" onClick={createTicketFromMsg} disabled={tBusy} className="gap-1.5">
                {tBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <TicketPlus className="w-4 h-4" />}
                ساخت تیکت
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
