import { statSync } from 'fs'
// db.ts مسیر واقعی فایل دیتابیس را در DATABASE_URL (در زمان import) resolve می‌کند.
// بدون این import، اگر SSE اولین مسیرِ بارگذاری‌شدهٔ پروسه باشد، dbPaths() ممکن است
// مسیر خام/نامعتبر را ببیند، statSync خطا بخورد و رویداد sync هرگز ارسال نشود.
import '@/lib/db'
import { acquireSseStream } from '@/lib/sse-guard'

/**
 * سینک لحظه‌ای ربات ↔ سایت (نسخهٔ ۱۲) — Server-Sent Events
 *
 * هر تغییری در دیتابیس (چه از ربات تلگرام، چه از خود سایت) فایل SQLite را
 * دست می‌زند؛ این endpoint امضای فایل (mtime + size) را هر ۱.۵ ثانیه می‌سنجد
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

// دور ۵۰ — همان قرارداد مسیر auth: اولین hop در x-forwarded-for
function clientIp(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for')
  return (fwd ? fwd.split(',')[0].trim() : request.headers.get('x-real-ip')) || 'local'
}

export async function GET(request: Request) {
  // اگر کلاینت پیش از شروع استریم قطع شده باشد، هیچ تایمری نسازیم
  if (request.signal.aborted) {
    return new Response(null, { status: 499, headers: { 'Cache-Control': 'no-store' } })
  }

  // دور ۵۰ — سقف اتصال هم‌زمان، پیش از ساخت استریم: این مسیر عمداً
  // بی‌احراز هویت است و هر اتصال تا ۱۰ دقیقه تایمر + استریم باز نگه می‌دارد؛
  // بدون سقف، صدها اتصال نیمه‌باز از یک اسکریپت منابع پروسه را فرسایش می‌داد
  const lease = acquireSseStream(clientIp(request))
  if (!lease.ok) {
    return new Response(
      JSON.stringify({ error: 'اتصال‌های زندهٔ هم‌زمان به سقف رسیده؛ چند لحظه بعد دوباره تلاش کنید' }),
      {
        status: 429,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': String(lease.retryAfterSeconds),
        },
      },
    )
  }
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

  // امضای اولیه خالی — اولین tick همیشه یک رویداد sync می‌فرستد تا کلاینتِ
  // تازه‌وصل، تغییرهای فاصلهٔ مرگِ اتصال (تا ۵ ثانیه + ری‌کانکت) را از دست ندهد؛
  // refetchِ روی اتصالِ تازه خودش همگرا می‌شود
  let lastSig = ''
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
        lease.release() // دور ۵۰ — abort و قاتلِ عمر؛ فراخوانِ دوباره امن است
        try {
          controller.close()
        } catch { /* ignore */ }
      }
      request.signal.addEventListener('abort', cleanup, { once: true })
      // عمرِ هر اتصال ۱۰ دقیقه — EventSource خودش دوباره وصل می‌شود
      killer = setTimeout(cleanup, MAX_STREAM_MS)
    },
    cancel() {
      if (timer) clearInterval(timer)
      if (killer) clearTimeout(killer)
      lease.release() // دور ۵۰ — مسیر دومِ بسته‌شدن (بدون abort)
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
