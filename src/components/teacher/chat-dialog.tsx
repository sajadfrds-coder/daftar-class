'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, MessageSquare, Send, X } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

/**
 * گفتگوی وب استاد↔شاگرد (دور ۴۵) — روی همان رشتهٔ ChatMessage چت تلگرامی.
 * استاد از پنل می‌نویسد؛ شاگرد در صفحهٔ خودش (وب) یا تلگرام جواب می‌دهد.
 */

export interface ChatMsg {
  id: string
  sender: 'student' | 'teacher' | string
  body: string
  kind?: string
  fileName?: string | null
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
  } catch { return '' }
}

export function ChatThread({
  messages,
  self,
  heightClass = 'max-h-[55vh]',
}: {
  messages: ChatMsg[]
  /** چه کسی این صفحه را می‌بیند — پیام‌های خودش سمت «end» (چپ در RTL) می‌افتند */
  self: 'student' | 'teacher'
  heightClass?: string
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
        return (
          <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
            <div
              className={cn(
                'max-w-[78%] rounded-2xl px-3.5 py-2 text-sm leading-6 whitespace-pre-wrap break-words shadow-sm',
                mine
                  ? 'bg-primary text-primary-foreground rounded-tl-sm'
                  : 'bg-muted border rounded-tr-sm',
              )}
            >
              <ChatLinkify text={m.body} />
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

  return (
    <Dialog open={Boolean(student)} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent dir="rtl" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-primary" />
            گفتگو با {student?.name}
          </DialogTitle>
          <DialogDescription>
            پیام‌های تلگرام و وب همین‌جا در یک رشته جمع‌اند؛ پاسخت به شاگرد در صفحهٔ خودش و (اگر وصل است) تلگرامش می‌رسد.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <ChatThread messages={messages} self="teacher" heightClass="max-h-[50vh]" />
        )}

        <div className="space-y-2">
          <Textarea
            id="teacher-chat-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="پیامت را بنویس… (لینک یوتیوب هم می‌فرستی، شاگرد یک‌کلیکی باز می‌کند)"
            className="text-sm"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send() }
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-muted-foreground">{err ? <span className="text-destructive">{err}</span> : 'Ctrl+Enter برای ارسال'}</span>
            <Button size="sm" id="teacher-chat-send" onClick={send} disabled={busy || !text.trim()} className="gap-1.5">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              ارسال
            </Button>
          </div>
        </div>
        <button onClick={onClose} className="absolute left-4 top-4 text-muted-foreground hover:text-foreground" aria-label="بستن">
          <X className="w-4 h-4" />
        </button>
      </DialogContent>
    </Dialog>
  )
}
