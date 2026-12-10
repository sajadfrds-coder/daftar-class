import { statSync } from 'fs'

/**
 * سینک لحظه‌ای ربات ↔ سایت (نسخهٔ ۱۲) — Server-Sent Events
 *
 * هر تغییری در دیتابیس (چه از ربات تلگرام، چه از خود سایت) فایل SQLite را
 * دست می‌کند؛ این endpoint امضای فایل (mtime + size) را هر ۱.۵ ثانیه می‌سنجد
 * و به محض تغییر رویداد `sync` می‌فرستد. کلاینت کوئری‌هایش را بی‌درنگ
 * تازه می‌کند — پس شاگردی که از ربات اضافه می‌شود بدون رفرش در پنل دیده می‌شود.
 *
 * بدون هیچ تغییری در مسیرهای نوشتن: فقط فایل را تماشا می‌کند.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

function dbPaths(): string[] {
  const raw = process.env.DATABASE_URL || ''
  const m = /^file:(.+?)(\?.*)?$/.exec(raw)
  if (!m) return []
  const base = m[1].replace(/^\/+/, '/')
  return [base, `${base}-wal`, `${base}-journal`]
}

const SIGN_INTERVAL_MS = 1_500
const MAX_STREAM_MS = 10 * 60_000

export async function GET(request: Request) {
  const paths = dbPaths()
  const encoder = new TextEncoder()

  const signature = (): string =>
    paths
      .map((p) => {
        try {
          const st = statSync(p)
          return `${Math.floor(st.mtimeMs)}:${st.size}`
        } catch {
          return '-'
        }
      })
      .join('|')

  let lastSig = signature()
  let timer: ReturnType<typeof setInterval> | null = null
  let killer: ReturnType<typeof setTimeout> | null = null

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch { /* بسته شده */ }
      }
      // اتصالِ دوبارهٔ خودکار مرورگر بعد از قطع
      send('retry: 4000\n\n')
      send(`event: hello\ndata: {"ok":true}\n\n`)

      timer = setInterval(() => {
        try {
          const sig = signature()
          if (sig !== lastSig) {
            lastSig = sig
            send(`event: sync\ndata: {"v":${Date.now()}}\n\n`)
          } else {
            // ضربان — پروکسی‌ها اتصال بی‌حرکت را نمی‌بندند
            send(': ping\n\n')
          }
        } catch { /* ignore */ }
      }, SIGN_INTERVAL_MS)

      const cleanup = () => {
        if (timer) clearInterval(timer)
        if (killer) clearTimeout(killer)
        try {
          controller.close()
        } catch { /* ignore */ }
      }
      request.signal.addEventListener('abort', cleanup)
      // عمرِ هر اتصال ۱۰ دقیقه — EventSource خودش دوباره وصل می‌شود
      killer = setTimeout(cleanup, MAX_STREAM_MS)
    },
    cancel() {
      if (timer) clearInterval(timer)
      if (killer) clearTimeout(killer)
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
