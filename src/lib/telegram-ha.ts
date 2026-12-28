import {
  getTelegram,
  parseTelegramUpdate,
  processUpdateOrdered,
  registerWebhook,
  removeWebhook,
  getWebhookStatus,
  isPublicDeploy,
  saveTelegram,
} from './telegram'
import { secureCompare } from './secure-compare'
import { getPublicBaseUrl, getSetting } from './settings'
import { logBotEvent } from './bot-stats'
import { createHash } from 'crypto'

// ————————————————————————————————————————————————
//  بالا-دست‌پذیری ربات تلگرام «دفتر کلاس» (HA)
//
//  هدف: ربات هیچ‌وقت قطع نشود — حتی وقتی لپتاپ استاد خاموش است یا
//  نمونهٔ اصلی (سندباکس/پنل استاد) موقتاً از دسترس خارج شده است.
//
//  نقش‌ها:
//   • نسخهٔ عمومی (TELEGRAM_POLL_DISABLED=1 → سایت منتشرشدهٔ ابری):
//       همیشه روشن است؛ وب‌هوک تلگرام به همین نسخه اشاره می‌کند.
//       آپدیت‌ها را می‌گیرد و با «رله» برای نمونهٔ اصلی می‌فرستد؛
//       اگر نمونهٔ اصلی در دسترس نبود، خودش پردازش می‌کند (fallback)
//       تا شاگرد هرگز بی‌پاسخ نماند.
//   • نمونهٔ اصلی (سندباکس): دیتابیس زندهٔ استاد. رله را می‌گیرد و
//       پردازش می‌کند؛ اگر نسخهٔ ابری دراز-مدت از دسترس خارج شد،
//       خودش Poll را به دست می‌گیرد (بازگشت به حالت قبل).
//
//  نگهبان (هر ۵ دقیقه):
//   • وب‌هوک همیشه به آدرس نسخهٔ ابری اشاره کند — اگر کسی حذفش کرد، دوباره ثبت می‌شود
//   • سلامت رله سنجیده می‌شود → رهبری زمان‌بند (یادآوری‌ها) بدون ارسال دوبل
//   • اگر ابر قطع بود: نمونهٔ اصلی موقتاً Poll می‌کند تا ابر برگردد
// ————————————————————————————————————————————————

/** آدرس مقصد رله — نمونهٔ اصلی (قابل تغییر از تنظیمات تلگرام) */
async function relayTarget(): Promise<string | null> {
  const t = await getTelegram()
  // دور ۲۱ — fail-closed: بدون relayUrl تنظیم‌شده، مقصد پیش‌فرض هاردکد استفاده نمی‌شود
  const url = String(t?.relayUrl || '').trim()
  if (!/^https?:\/\//i.test(url)) return null
  return url.replace(/\/+$/, '')
}

// ——— سلامت رله ———

let relayLastOkAt = 0
let relayFailStreak = 0

/**
 * آیا نمونهٔ اصلی در دسترس به نظر می‌رسد؟
 * تا اولین پروب «فرضِ سالم» است (محافظه‌کارانه — تا نسخهٔ ابری بی‌دلیل
 * رهبری زمان‌بند را نگیرد و یادآوری‌ها دوبل نشوند). بعد از اولین پروب،
 * سلامت تا ۱۵ دقیقه معتبر است.
 */
export function relayHealthy(): boolean {
  if (relayLastOkAt === 0) return true
  return Date.now() - relayLastOkAt < 15 * 60_000
}

/** سنجش سلامت رله — پینگ سبک به نمونهٔ اصلی */
export async function probeRelay(): Promise<boolean> {
  const target = await relayTarget()
  if (!target) return false
  try {
    const res = await fetch(`${target}/api/ping`, {
      signal: AbortSignal.timeout(5_000),
      cache: 'no-store',
    })
    if (res.ok) {
      relayLastOkAt = Date.now()
      relayFailStreak = 0
      return true
    }
  } catch {
    /* در دسترس نیست */
  }
  relayFailStreak++
  return false
}

// ——— رلهٔ آپدیت: نسخهٔ عمومی → نمونهٔ اصلی ———

/**
 * فرستادن یک آپدیت خام به نمونهٔ اصلی:
 *  - رمز مشترک (webhookSecret) در هدر → نمونهٔ اصلی فقط درخواست معتبر را می‌پذیرد
 *  - اگر ۲xx برگشت یعنی نمونهٔ اصلی آن را پذیرفت و پردازش می‌کند
 *  - تایم‌اوت کوتاه (۶ ثانیه): تلگرام نباید منتظر بماند
 */
export async function relayUpdate(raw: unknown, timeoutMs = 6_000): Promise<boolean> {
  const t = await getTelegram()
  const target = await relayTarget()
  if (!target || !t?.webhookSecret) return false
  try {
    const res = await fetch(`${target}/api/telegram/relay`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-telegram-relay-secret': t.webhookSecret,
      },
      body: JSON.stringify(raw),
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    })
    const ok = res.status >= 200 && res.status < 300
    if (ok) {
      relayLastOkAt = Date.now()
      relayFailStreak = 0
    } else {
      relayFailStreak++
    }
    return ok
  } catch {
    relayFailStreak++
    return false
  }
}

// ——— رهبری زمان‌بند (ضد ارسال دوبل) ———

/**
 * آیا «این» نمونه باید کارهای زمان‌بندی‌شده (یادآوری‌ها، گزارش‌ها، بکاپ) را انجام دهد؟
 *  • نمونهٔ اصلی: همیشه بله (دیتابیس زنده + پنل استاد همین‌جاست)
 *  • نسخهٔ عمومی: فقط وقتی نمونهٔ اصلی مرده باشد (رله ناسالم) — تا هیچ
 *    یادآوری‌ای از دست نرود؛ بعد از بازگشت نمونهٔ اصلی، دوباره آماده‌باش می‌شود.
 */
export async function schedulerLeaderActive(): Promise<boolean> {
  if (!isPublicDeploy()) return true
  // ——— دور ۶۵ — پارادوکسِ رلهٔ خودی ———
  // شاهد: autoSnapshotLastAt از ۲۰۲۶-۱۲-۱۶ یخ زده است. از دور ۴۳،
  // نمونهٔ اصلی (سندباکس، با دیتابیسِ زنده) هم با TELEGRAM_POLL_DISABLED=1
  // بالا می‌آید → isPublicDeploy() او را «نسخهٔ ابری» می‌پندارد → رهبریِ
  // زمان‌بند را به مقصدِ رله واگذار می‌کند — و مقصدِ رله خودِ همینِ اوست
  // (URL پیش‌نمایش همین نمونه) → همیشه «سالم» دیده می‌شود → هیچ‌وقت رهبر
  // نمی‌شود → یادآوری/گزارش/بکاپ برای همیشه خاموش. اگر مقصدِ رله خودِ ماست،
  // ما نمونهٔ اصلی‌ایم و رهبرِ زمان‌بند خودِ ما هستیم.
  if (await relayTargetIsSelf()) return true
  return !(await Promise.resolve(relayHealthy()))
}

/** اثر انگشتِ این نمونه — sha256(instanceId)، ۱۰ کاراکتر اول (محافظه‌کارانه) */
async function instanceFingerprint(): Promise<string | null> {
  try {
    const id = await getSetting<string>('instanceId')
    if (!id) return null
    return createHash('sha256').update(String(id)).digest('hex').slice(0, 10)
  } catch {
    return null
  }
}

/** دور ۶۵ — مقصدِ رله خودِ همین نمونه است؟ (پینگ + مقایسهٔ iid) */
async function relayTargetIsSelf(): Promise<boolean> {
  const target = await relayTarget()
  if (!target) return false
  const mine = await instanceFingerprint()
  if (!mine) return false
  try {
    const res = await fetch(`${target}/api/ping`, {
      signal: AbortSignal.timeout(5_000),
      cache: 'no-store',
    })
    if (!res.ok) return false
    const j = (await res.json()) as { iid?: string | null }
    return typeof j.iid === 'string' && j.iid === mine
  } catch {
    return false
  }
}

// ——— پردازش وب‌هوک (با رله) ———

/**
 * پردازش درخواست وب‌هوک تلگرام — فقط نسخهٔ ابری این را می‌گیرد:
 *  ۱. رمز مخفی هدر باید با رمز ذخیره‌شده یکی باشد (۴۰۱)
 *  ۲. آپدیت خام با رله به نمونهٔ اصلی می‌رود؛ اگر پذیرفته شد، همان‌جا
 *     پردازش می‌شود (پاسخ‌ها در دیتابیس زندهٔ استاد ثبت می‌شوند)
 *  ۳. اگر رله شکست خورد (نمونهٔ اصلی خاموش است)، همین‌جا پردازش می‌شود
 *  ۴. همیشه ۲۰۰ برمی‌گردد (به‌جز ۴۰۱/۵۰۳) تا تلگرام آپدیت را دوباره نفرستد
 */
export async function handleIncomingWebhook(request: Request): Promise<{ ok: boolean; status: number }> {
  const t = await getTelegram()
  if (!t?.botToken || !t.webhookSecret) return { ok: false, status: 503 }
  const provided = request.headers.get('x-telegram-bot-api-secret-token') || ''
  // دور ۲۳: مقایسهٔ زمان-ثابت (timing-safe) — قبلاً === خام بود
  if (!secureCompare(provided, t.webhookSecret)) return { ok: false, status: 401 }

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return { ok: true, status: 200 } // بدنهٔ خراب را بپذیر و رد شو
  }
  const u = parseTelegramUpdate(raw)
  if (!u) return { ok: true, status: 200 }

  // رله به نمونهٔ اصلی — فقط نسخهٔ عمومی (خودِ نمونهٔ اصلی اگر وب‌هوکش را
  // دستی تست کند، مستقیم پردازش می‌کند)
  if (isPublicDeploy()) {
    try {
      const relayed = await relayUpdate(raw)
      if (relayed) {
        // دور ۳۱ (مرحلهٔ ۲۱ ممیزی) — offset مسیر وب‌هوک/رله هم persist می‌شود:
        // قبلاً فقط مسیر Poll ذخیره می‌کرد؛ پس از removeWebhook/تغییر رهبری،
        // getUpdates از offset کهنه شروع می‌کرد و آپدیت‌های وب‌هوکیِ اخیر
        // دوباره پردازش می‌شدند (پاسخ‌های دوبل انبوه).
        void saveTelegram({ offset: u.updateId }).catch(() => {})
        return { ok: true, status: 200 } // پردازش در نمونهٔ اصلی
      }
    } catch {
      /* رله شکست خورد — ادامه با پردازش محلی */
    }
  }

  // ——— ماژول ارسال چندفایلی: اگر شاگرد در حال ارسال چندفایلی است ———
  // فایل/متن به submission-multi.ts هدایت می‌شود قبل از پردازش عادی
  // دور ۸۴: دستورها («/») دیگر این‌جا خورده نمی‌شوند — گاردِ مشترکِ
  // shouldBypassPendingText داخلِ checkPendingSubmissionText است تا شاگردِ
  // وسطِ جریان، /cancel و /menu و /tasks را هم بگیرد (هم‌قاموسِ مسیرِ Poll).
  try {
    const { checkPendingSubmission, checkPendingSubmissionText } = await import('./submission-multi')
    if (u.media && await checkPendingSubmission(u)) return { ok: true, status: 200 }
    if (u.text && await checkPendingSubmissionText(u)) return { ok: true, status: 200 }
  } catch {}

  // پردازش محلی (پس‌زمینه) — پاسخ فوری به تلگرام (موزازی مرتب: ۹۳)
  void processUpdateOrdered(u)
    .then(() => {
      // دور ۳۱ — offset فقط پس از پردازش موفق ذخیره می‌شود (الگوی دور ۲۲ Poll)
      void saveTelegram({ offset: u.updateId }).catch(() => {})
    })
    .catch((e) => console.error('[telegram] webhook process failed', e))
  return { ok: true, status: 200 }
}

// ——— نگهبان HA (هر ۵ دقیقه) ———

let guardTimer: ReturnType<typeof setInterval> | null = null
let guardBusy = false
let cloudFailStreak = 0
let cloudFirstFailAt = 0

/** پینگ سبک نسخهٔ ابری — فقط از نمونهٔ اصلی */
async function probeCloud(): Promise<boolean> {
  const base = ((await getPublicBaseUrl()) || '').replace(/\/+$/, '')
  if (!base) return false
  try {
    const res = await fetch(`${base}/api/ping`, {
      signal: AbortSignal.timeout(6_000),
      cache: 'no-store',
    })
    return res.ok
  } catch {
    return false
  }
}

/**
 * یک دور نگهداشت:
 *  • نسخهٔ ابری: وب‌هوک به خودش اشاره کند (ترمیم خودکار) + سنجش رله
 *  • نسخهٔ اصلی: ابر سالم است؟ وب‌هوک فعال بماند؛ ابر قطعِ طولانی؟
 *    Poll خودکار به دست گرفته می‌شود تا ربات حتی بدون ابر هم زنده بماند.
 */
export async function maintainBotHa(): Promise<void> {
  const t = await getTelegram()
  // دور ۶۴ — بی‌توکن دیگر «بی‌سروصدا» برنمی‌گردیم: همان getTelegramِ همین خط
  // آلارمِ یک‌ساعتهٔ «توکن ربات در تنظیمات نیست — ربات خاموش است» را می‌سازد
  // (لاگ + رخداد پنل). شاهد حادثهٔ ۲۰۲۶-۱۲-۲۱: این returnِ خاموش روزها ماند.
  if (!t?.botToken) return
  const base = ((await getPublicBaseUrl()) || '').replace(/\/+$/, '')
  if (!base) return

  if (isPublicDeploy()) {
    // ——— نسخهٔ ابری: وب‌هوک همیشه روشن و به خودم اشاره کند ———
    try {
      const st = await getWebhookStatus()
      const expected = `${base}/api/telegram/webhook`
      // دور ۱: فقط وقتی تلگرام «قطعاً» می‌گوید وب‌هوک خاموش/مغیر است اقدام کن —
      // قبلاً هر خطای لحظه‌ای شبکه = ثبت مجدد (۸ بار در یک روز در لاگ)
      if (!st.unknown && (!st.active || (st.url && !st.url.startsWith(expected)))) {
        const r = await registerWebhook(base)
        if (r.ok) console.log('[bot-ha] webhook repaired →', expected)
      }
    } catch (e) {
      console.error('[bot-ha] webhook repair failed', e)
    }
    await probeRelay()
    return
  }

  // ——— نمونهٔ اصلی ———
  const cloudOk = await probeCloud()
  if (cloudOk) {
    cloudFailStreak = 0
    cloudFirstFailAt = 0
    // دور ۲۹ — احترام به نیتِ اپراتور: این نمونه در حالت Poll است (DB:
    // webhookUrl=null و pollEnabled=true). قبلاً نگهبان بی‌قید وب‌هوک را به
    // ابرِ زنده ثبت می‌کرد و رلهٔ ابری (وب‌هوک→ابر→رله→اینجا) شکسته بود —
    // یعنی آپدیت‌ها به ابر می‌رفت و همان‌جا می‌مُرد؛ ربات «ارسالش سالم ولی
    // دریافتش کور» می‌شد (شاهد ۲۰۲۶-۱۲-۱۵). حالا وب‌هوک فقط وقتی
    // خودکار (ثبت/ترمیم) می‌شود که خودِ اپراتور حالتِ وب‌هوک را خواسته باشد.
    const wantsWebhook = t.webhookUrl != null || t.pollEnabled === false
    if (!wantsWebhook) return
    // وب‌هوک باید فعال باشد (آپدیت‌ها از مسیر ابری+رله می‌رسند)
    try {
      const st = await getWebhookStatus()
      if (!st.unknown && !st.active) {
        const r = await registerWebhook(base)
        if (r.ok) console.log('[bot-ha] webhook registered →', base)
      }
    } catch (e) {
      console.error('[bot-ha] webhook check failed', e)
    }
    return
  }

  // ابر در دسترس نیست — بعد از دو شکست پیوسته و ۱۰ دقیقه، Poll را می‌گیریم
  cloudFailStreak++
  if (cloudFirstFailAt === 0) cloudFirstFailAt = Date.now()
  try {
    const st = await getWebhookStatus()
    if (cloudFailStreak >= 2 && Date.now() - cloudFirstFailAt >= 10 * 60_000 && st.active && !st.unknown) {
      const r = await removeWebhook()
      if (r.ok) {
        console.log('[bot-ha] نسخهٔ ابری در دسترس نیست — Poll محلی فعال شد')
        // گزارش سوئیچ در پنل سلامت ربات (۹۵)
        void logBotEvent({
          kind: 'ha',
          title: 'سوئیچ اضطراری: وب‌هوک → Poll محلی',
          detail: `نسخهٔ ابری از ${new Date(cloudFirstFailAt).toISOString()} پاسخ نمی‌داد — آپدیت‌ها موقتاً مستقیم خوانده می‌شوند.`,
        })
      }
    }
  } catch {
    /* اگر getWebhookInfo هم جواب نداد، دفعهٔ بعد دوباره می‌کوشیم */
  }
}

/** سلامت رله از بیرون — برای API سلامت ربات (۹۱) */
export function relayHealthInfo(): { lastOkAt: number | null; failStreak: number } {
  return { lastOkAt: relayLastOkAt || null, failStreak: relayFailStreak }
}

async function runGuard(): Promise<void> {
  if (guardBusy) return
  guardBusy = true
  try {
    await maintainBotHa()
  } catch (e) {
    console.error('[bot-ha] guard failed', e)
  } finally {
    guardBusy = false
  }
}

/** شروع نگهبان دائمی — هر ۵ دقیقه + یک بار ۲۰ ثانیه بعد از بالا آمدن سرور */
export function startBotHaGuard(): void {
  if (guardTimer) return
  guardTimer = setInterval(() => {
    void runGuard()
  }, 5 * 60_000)
  setTimeout(() => {
    void runGuard()
  }, 20_000)
  console.log('[bot-ha] نگهبان روشن شد — ترمیم وب‌هوک و سلامت رله، هر ۵ دقیقه')
}
