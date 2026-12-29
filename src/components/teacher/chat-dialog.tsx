'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { FileText, Loader2, MessageSquare, Play, Send, X } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { youtubeEmbedUrl, youtubeVideoIds } from '@/lib/youtube'
import {
  attachLabel,
  chatAttachmentUrl,
  isAudioAttach,
  isImageAttach,
  isVideoAttach,
} from '@/lib/chat-attachment-core'

/**
 * گفتگوی وب استاد↔شاگرد (دور ۴۵) — روی همان رشتهٔ ChatMessage چت تلگرامی.
 * استاد از پنل می‌نویسد؛ شاگرد در صفحهٔ خودش (وب) یا تلگرام جواب می‌دهد.
 * دور ۵۲: لینک‌های یوتیوب داخل حباب، به‌صورت پخش‌کنندهٔ تعبیه‌شده نشان داده می‌شوند.
 *
 * دور ۸۶ — پیوستِ گفتگو: عکس/صدا/ویدیو/فایل داخلِ حباب (ChatAttachment) —
 * شاملِ رسانه‌های قدیمیِ تلگرام و پیوست‌های چتِ دو سو. بایت‌ها از
 * /api/messages/file سرو می‌شوند با دروازهٔ «مالکیتِ گفتگو»: استادِ واردشده
 * بی‌توکن؛ شاگرد با ?s=token (propِ token همین‌جا پاس می‌شود).
 */

export interface ChatMsg {
  id: string
  sender: 'student' | 'teacher' | string
  body: string
  kind?: string
  fileName?: string | null
  /** دور ۸۶ — کلیدِ ذخیرهٔ پیوست (drv-… یا hex.ext) — null یعنی بدون فایل */
  fileId?: string | null
  /** دور ۸۶ — MIME واقعیِ پیوست (تصمیمِ رندر — مقدم بر kind) */
  mime?: string | null
  readByTeacher?: boolean
  readByStudent?: boolean
  at: string
}

/** لینک‌ها (از جمله یوتیوب) قابل کلیک render می‌شوند */
export function ChatLinkify({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g)
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a
            key={i}
            href={p}
            target="_blank"
            rel="noreferrer"
            dir="ltr"
            className="text-primary underline underline-offset-2 break-all"
            onClick={(e) => e.stopPropagation()}
          >
            {p}
          </a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  )
}

function timeFa(iso: string) {
  try {
    return new Date(iso).toLocaleString('fa-IR', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
  } catch {
    return ''
  }
}

/** ——— دور ۵۲: پخش‌کنندهٔ یوتیوب داخل حباب چت ———
 * شاگرد و استاد بدون خروج از برنامه ویدیوی درس را همین‌جا می‌بینند.
 * حداکثر ۲ ویدیو در هر پیام (پرهیز از سنگین‌شدن صفحهٔ گوشی). */
export function YouTubeInline({ ids }: { ids: string[] }) {
  if (ids.length === 0) return null
  return (
    <div className="space-y-2 mt-2 w-full">
      {ids.map((id) => (
        <div key={id} className="overflow-hidden rounded-xl border border-black/10 dark:border-white/15 bg-black">
          <iframe
            src={youtubeEmbedUrl(id)}
            title="پخش ویدیوی یوتیوب"
            className="w-full aspect-video block"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      ))}
    </div>
  )
}

/** ——— دور ۸۶: کارتِ پیوستِ گفتگو ———
 * پیش‌نمایشِ عکس (کلیک = اصلی)، پخش‌کنندهٔ صدا/ویدیو یا کارتِ فایل با دانلود.
 * تصمیمِ رندر از هستهٔ خالصِ chat-attachment-core (mime مقدم بر kind —
 * ردیف‌های 'document'ِ قدیمی هم درست رندر می‌شوند). */
export function ChatAttachment({
  msg,
  token,
}: {
  msg: Pick<ChatMsg, 'id' | 'kind' | 'fileName' | 'fileId' | 'mime'>
  /** توکنِ پنلِ شاگرد — پیوست با ?s= سرو می‌شود (استاد: خالی) */
  token?: string
}) {
  if (!msg.fileId) return null
  const kind = msg.kind || 'document'
  const mime = msg.mime || null

  // عکس — پیش‌نمایش داخل حباب، کلیک = تصویرِ اصلی
  if (isImageAttach(kind, mime)) {
    return (
      <a
        href={chatAttachmentUrl(msg.id, { token })}
        target="_blank"
        rel="noreferrer"
        className="block mt-1"
        title="بازکردن تصویر اصلی"
      >
        {/* eslint-disable-next-line @next/next/no-img-element — تصویرِ توکن‌دار از مسیرِ API خودمان؛ next/image این‌جا مهندسیِ اضافه است */}
        <img
          src={chatAttachmentUrl(msg.id, { token })}
          alt={msg.fileName || 'تصویر'}
          loading="lazy"
          className="rounded-lg max-h-64 w-auto max-w-full object-contain border border-black/10 dark:border-white/10"
        />
      </a>
    )
  }

  // صدا/ویس — پخش‌کنندهٔ داخل حباب
  if (isAudioAttach(kind, mime)) {
    return (
      <audio
        controls
        preload="metadata"
        src={chatAttachmentUrl(msg.id, { token })}
        className="w-full max-w-72 my-1"
        dir="ltr"
      />
    )
  }

  // ویدیو — پخش‌کنندهٔ داخل حباب
  if (isVideoAttach(kind, mime)) {
    return (
      <video
        controls
        preload="metadata"
        src={chatAttachmentUrl(msg.id, { token })}
        className="w-full max-w-80 rounded-lg my-1"
        dir="ltr"
      />
    )
  }

  // کارتِ فایل — نام + برچسب + دانلود
  return (
    <a
      href={chatAttachmentUrl(msg.id, { token, download: true })}
      download
      className="mt-1 flex items-center gap-2 rounded-lg border border-black/10 dark:border-white/15 bg-black/5 dark:bg-white/10 px-2.5 py-2 min-w-0 max-w-72 hover:bg-black/10 dark:hover:bg-white/15 transition-colors"
      title="دانلود فایل"
    >
      <FileText className="w-4 h-4 shrink-0" />
      <span className="text-xs truncate flex-1" dir="auto">
        {msg.fileName || 'فایل'}
      </span>
      <span className="text-[10px] shrink-0 opacity-70">{attachLabel(kind)}</span>
    </a>
  )
}

export function ChatThread({
  messages,
  self,
  heightClass = 'max-h-[55vh]',
  token,
}: {
  messages: ChatMsg[]
  /** چه کسی این صفحه را می‌بیند — پیام‌های خودش سمت «end» (چپ در RTL) می‌افتند */
  self: 'student' | 'teacher'
  heightClass?: string
  /** دور ۸۶ — توکنِ پنلِ شاگرد؛ پیوست‌ها با ?s= سرو می‌شوند (استاد: خالی) */
  token?: string
}) {
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])
  return (
    <div className={cn('overflow-y-auto space-y-2.5 p-0.5', heightClass)}>
      {messages.length === 0 && (
        <p className="text-center text-sm text-muted-foreground py-8">هنوز پیامی نیست — اولین پیام را بفرست 👋</p>
      )}
      {messages.map((m, idx) => {
        const mine = m.sender === self
        const isLastMine = mine && !messages.slice(idx + 1).some((x) => x.sender === self)
        const seen = self === 'teacher' ? m.readByStudent : m.readByTeacher
        const ytIds = youtubeVideoIds(m.body)
        return (
          <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
            <div
              className={cn(
                'rounded-2xl px-3.5 py-2 text-sm leading-6 whitespace-pre-wrap break-words shadow-sm',
                mine
                  ? 'bg-primary text-primary-foreground rounded-tl-sm'
                  : 'bg-muted border rounded-tr-sm',
                // حبابِ دارای ویدیو/پیوست عریض‌تر می‌شود تا پخش‌کننده/کارت جا بگیرد
                (ytIds.length > 0 || m.fileId) && 'max-w-[95%]',
              )}
            >
              {/* دور ۸۶ — پیوست: پیش‌نمایشِ عکس / پخش‌کنندهٔ صدا و ویدیو / کارتِ فایل */}
              {m.fileId ? <ChatAttachment msg={m} token={token} /> : null}
              {/* متن — فقط اگر هست (پیوستِ بی‌کپشن فقط کارت دارد)؛
                  رسانهٔ بدونِ فایل برچسبِ جنسش را می‌گیرد */}
              {m.body ? (
                <ChatLinkify text={m.body} />
              ) : m.fileId ? null : m.kind && m.kind !== 'text' ? (
                <span className="text-xs opacity-80">{attachLabel(m.kind)}</span>
              ) : null}
              {ytIds.length > 0 && <YouTubeInline ids={ytIds} />}
              <div className={cn('mt-1 flex gap-1.5 text-[10px]', mine ? 'text-primary-foreground/70' : 'text-muted-foreground')}>
                <span>{timeFa(m.at)}</span>
                {mine && isLastMine && (seen ? '✅ دیده شد' : '✓')}
              </div>
            </div>
          </div>
        )
      })}
      <div ref={endRef} />
    </div>
  )
}

export default function ChatDialog({
  student,
  onClose,
}: {
  student: { id: string; name: string } | null
  onClose: () => void
}) {
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  // ——— دور ۵۲: فرستندهٔ سریع ویدیوی یوتیوب ———
  const [ytOpen, setYtOpen] = useState(false)
  const [ytUrl, setYtUrl] = useState('')
  const [ytCaption, setYtCaption] = useState('')
  const [ytBusy, setYtBusy] = useState(false)
  const [ytErr, setYtErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!student) return
    try {
      const r = await fetch(`/api/chat?studentId=${encodeURIComponent(student.id)}`, { cache: 'no-store' })
      const j = await r.json()
      if (r.ok) setMessages(j.messages || [])
    } catch { /* رفرش بعدی */ }
    finally { setLoading(false) }
  }, [student])

  useEffect(() => {
    // دور ۵۱ — بازنشانی دیالوگ با تغییر/بسته‌شدن شاگرد (الگوی متعارفِ reset-on-prop)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- بازنشانی دیالوگ پیش از بارگذاری پیام‌های شاگردِ تازه (reset-on-prop)
    if (!student) { setMessages([]); setLoading(true); return }
    void load()
    const iv = setInterval(() => { void load() }, 8000)
    return () => clearInterval(iv)
  }, [student, load])

  const send = async () => {
    if (!student || !text.trim() || busy) return
    setBusy(true); setErr(null)
    try {
      const r = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: student.id, body: text.trim() }),
      })
      const j = await r.json()
      if (!r.ok) { setErr(j.error || 'ارسال ناموفق بود'); return }
      setMessages((ms) => [...ms, j.message])
      setText('')
    } catch { setErr('ارتباط برقرار نشد — دوباره تلاش کن') }
    finally { setBusy(false) }
  }

  // ——— دور ۵۲: ارسال ویدیوی یوتیوب به همین شاگرد ———
  // متنِ پیام «کپشن + لینک» می‌شود؛ در وب، پخش‌کنندهٔ تعبیه‌شده بالا می‌آید و
  // در تلگرام (اگر وصل است) پیش‌نمایش ویدیو با تصویر می‌رسد.
  const sendVideo = async () => {
    if (!student || ytBusy) return
    if (!ytUrl.trim()) { setYtErr('لینک ویدیو را بگذار'); return }
    setYtBusy(true); setYtErr(null)
    try {
      const body = (ytCaption.trim() ? ytCaption.trim() + '\n' : '') + ytUrl.trim()
      const r = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: student.id, body }),
      })
      const j = await r.json()
      if (!r.ok) { setYtErr(j.error || 'ارسال ویدیو ناموفق بود'); return }
      setMessages((ms) => [...ms, j.message])
      setYtUrl(''); setYtCaption(''); setYtOpen(false)
    } catch { setYtErr('ارتباط برقرار نشد — دوباره تلاش کن') }
    finally { setYtBusy(false) }
  }

  return (
    <Dialog open={Boolean(student)} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent dir="rtl" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-primary" />
            گفتگو با {student?.name}
          </DialogTitle>
          <DialogDescription>
            پیام‌های تلگرام و وب همین‌جا در یک رشته جمع‌اند؛ رسانه‌ها و پیوست‌ها هم همین‌جا نمایش داده می‌شوند. پاسخت به شاگرد در صفحهٔ خودش و (اگر وصل است) تلگرامش می‌رسد.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <ChatThread messages={messages} self="teacher" heightClass="max-h-[50vh]" />
        )}

        <div className="space-y-2">
          {ytOpen && (
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
              <p className="text-xs font-medium flex items-center gap-1.5">
                <Play className="w-3.5 h-3.5 text-primary" />
                ارسال ویدیوی یوتیوب — داخل چتِ شاگرد پخش‌کننده می‌نشیند و تلگرامش (اگر وصل است) پیش‌نمایش تصویری می‌گیرد
              </p>
              <Input
                id="yt-chat-url"
                value={ytUrl}
                onChange={(e) => setYtUrl(e.target.value)}
                dir="ltr"
                placeholder="https://www.youtube.com/watch?v=… یا youtu.be/…"
                className="text-xs h-9"
                maxLength={600}
              />
              <Input
                id="yt-chat-caption"
                value={ytCaption}
                onChange={(e) => setYtCaption(e.target.value)}
                placeholder="توضیح کوتاه (اختیاری) — مثلاً: درس ۵ گرامر گذشت‎ه"
                className="text-xs h-9"
                maxLength={500}
              />
              {ytErr && <p className="text-xs text-destructive">{ytErr}</p>}
              <div className="flex gap-2">
                <Button size="sm" id="yt-chat-send" onClick={sendVideo} disabled={ytBusy || !ytUrl.trim()} className="gap-1.5">
                  {ytBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                  ارسال ویدیو
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setYtOpen(false)} disabled={ytBusy}>بی‌خیال</Button>
              </div>
            </div>
          )}
          <Textarea
            id="teacher-chat-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="پیامت را بنویس… (لینک یوتیوب هم می‌فرستی، همین‌جا پخش می‌شود)"
            className="text-sm"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send() }
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-muted-foreground">{err ? <span className="text-destructive">{err}</span> : 'Ctrl+Enter برای ارسال'}</span>
            <div className="flex items-center gap-1.5">
              {!ytOpen && (
                <Button size="sm" variant="outline" id="yt-chat-open" onClick={() => setYtOpen(true)} disabled={busy} className="gap-1.5" title="ارسال ویدیوی یوتیوب">
                  <Play className="w-4 h-4" />
                  ویدیو
                </Button>
              )}
              <Button size="sm" id="teacher-chat-send" onClick={send} disabled={busy || !text.trim()} className="gap-1.5">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                ارسال
              </Button>
            </div>
          </div>
        </div>
        <button onClick={onClose} className="absolute left-4 top-4 text-muted-foreground hover:text-foreground" aria-label="بستن">
          <X className="w-4 h-4" />
        </button>
      </DialogContent>
    </Dialog>
  )
}
