'use client'

import { useState } from 'react'
import {
  Banknote, Bot, BookOpenCheck, Brain, CalendarDays, CheckCircle2, ClipboardList,
  GraduationCap, Loader2, Send, ShieldCheck, Sparkles, Users, Wallet,
} from 'lucide-react'

/**
 * صفحهٔ معرفی تجاری «دفتر کلاس» (فاز ۴) — فروش به استادان دیگر زبان.
 * فرم «درخواست دمو» به /api/waitlist (public_request) می‌رود و در پنل استاد فعلی،
 * تب «آموزشگاه ← لیست انتظار» ظاهر می‌شود.
 */

const FEATURES = [
  {
    icon: ClipboardList,
    title: 'مدیریت کامل شاگردها',
    desc: 'پروندهٔ آموزشی، جلسات، تکالیف با چک‌لیست، تحویل عکس/ویس/فایل و بازخورد صوتی — همه در یک پنل فارسی.',
  },
  {
    icon: Bot,
    title: 'ربات تلگرام ۶۰+ قابلیت',
    desc: 'یادآوری کلاس و تکلیف، تحویل از تلگرام، تایید وقت، نظرسنجی، گیمیفیکیشن (XP و نشان) و صفحهٔ والدین.',
  },
  {
    icon: Wallet,
    title: 'مالی خودکار',
    desc: 'نرخ ساعتی، بدهی خودکار از جلسات، پکیج چندجلسه‌ای، درآمد ماهانه و سود خالص، رسید چاپی و یادآوری پرداخت.',
  },
  {
    icon: GraduationCap,
    title: 'آزمون آنلاین و کارنامه',
    desc: 'بانک سؤال، آزمون چندگزینه‌ای/جای‌خالی با تصحیح خودکار، تعیین سطح، دفتر نمرات و کارنامهٔ چاپی PDF.',
  },
  {
    icon: Brain,
    title: 'معلم خصوصی هوشمند',
    desc: 'طرح درس، تمرین و آزمون می‌سازد؛ نوشتار را تصحیح می‌کند؛ با شاگرد به اسپانیایی گفتگو می‌کند و ویس‌هایش را ارزیابی می‌کند.',
  },
  {
    icon: Users,
    title: 'چند استادی و آموزشگاه',
    desc: 'نقش‌ها (مالک/استاد/فقط‌خواندن)، داشبورد آموزشگاه، لیست انتظار، گروه‌ها و لاگ ممیزی — آمادهٔ تیم تدریس.',
  },
]

const PLANS = [
  {
    name: 'تک‌استاد',
    price: 'رایگان',
    period: 'همیشه',
    highlight: false,
    items: ['یک استاد و شاگردهای نامحدود', 'ربات تلگرام کامل', 'پنل شاگرد و والدین', 'بکاپ خودکار محلی + درایو'],
  },
  {
    name: 'حرفه‌ای',
    price: '۲۹۰ هزار تومان',
    period: 'ماهانه',
    highlight: true,
    items: ['همهٔ قابلیت‌های رایگان', 'لایهٔ هوشمند AI (طرح درس، تصحیح، دستیار)', 'آزمون آنلاین و کارنامه', 'مالی کامل + پکیج و گزارش‌ها', 'پشتیبانی اولویت‌دار'],
  },
  {
    name: 'آموزشگاه',
    price: 'تماس بگیرید',
    period: 'سفارشی',
    highlight: false,
    items: ['چند استاد و چند شعبه', 'داشبورد مدیریتی و ممیزی', 'اساتید و نقش‌های نامحدود', 'راه‌اندازی و آموزش اختصاصی'],
  },
]

export default function LandingPage() {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || !name.trim() || !phone.trim()) return
    setBusy(true)
    setError(null)
    try {
      const r = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'public_request', name, phone, note }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'خطا در ارسال')
      setDone(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div dir="rtl" className="min-h-screen bg-background text-foreground">
      {/* ——— هدر ——— */}
      <header className="sticky top-0 z-40 border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-primary text-primary-foreground flex items-center justify-center">
              <BookOpenCheck className="w-5 h-5" />
            </div>
            <div>
              <p className="font-bold leading-tight">دفتر کلاس</p>
              <p className="text-[11px] text-muted-foreground leading-tight">سامانهٔ مدیریت شاگردان زبان</p>
            </div>
          </div>
          <a href="/" className="text-sm text-primary hover:underline">ورود به پنل</a>
        </div>
      </header>

      {/* ——— هیرو ——— */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-b from-primary/10 to-transparent pointer-events-none" />
        <div className="max-w-5xl mx-auto px-4 pt-16 pb-14 text-center relative">
          <span className="inline-flex items-center gap-1.5 rounded-full border bg-card px-3.5 py-1.5 text-xs text-muted-foreground">
            <Sparkles className="w-3.5 h-3.5 text-violet-600" />
            ساخته‌شده بر پایهٔ تجربهٔ واقعی یک معلم خصوصی اسپانیایی
          </span>
          <h1 className="text-3xl md:text-5xl font-extrabold leading-[1.35] mt-6">
            کل کلاس زبان‌ات را
            <span className="text-primary"> یک‌جا</span> و <span className="text-primary">خودکار</span> مدیریت کن
          </h1>
          <p className="text-muted-foreground max-w-2xl mx-auto leading-8 mt-5 text-sm md:text-base">
            جلسات، تکالیف، ربات تلگرام، مالی، آزمون و کارنامه — با دستیار هوشمندی که طرح درس می‌سازد،
            نوشتار را تصحیح می‌کند و با شاگردهایت به اسپانیایی گفتگو می‌کند.
            شاگرد و والدین هم پنل اختصاصی خودشان را دارند.
          </p>
          <div className="flex flex-wrap justify-center gap-3 mt-8">
            <a href="#demo" className="inline-flex items-center gap-2 rounded-xl bg-primary text-primary-foreground px-6 py-3 text-sm font-bold hover:opacity-90 transition-opacity">
              <Send className="w-4 h-4 -rotate-45" /> درخواست دمو رایگان
            </a>
            <a href="#features" className="inline-flex items-center gap-2 rounded-xl border px-6 py-3 text-sm font-medium hover:bg-accent transition-colors">
              دیدن قابلیت‌ها
            </a>
          </div>
          <div className="flex flex-wrap justify-center gap-x-6 gap-y-2 mt-8 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> بدون نصب — روی گوشی و کامپیوتر</span>
            <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> فارسی و راست‌به‌چپ</span>
            <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> بکاپ خودکار گوگل درایو</span>
          </div>
        </div>
      </section>

      {/* ——— قابلیت‌ها ——— */}
      <section id="features" className="max-w-5xl mx-auto px-4 py-14">
        <h2 className="text-2xl font-bold text-center">هرچیزی که یک کلاس زبان لازم دارد</h2>
        <p className="text-center text-muted-foreground text-sm mt-3">از ثبت اولین جلسه تا کارنامهٔ پایان ترم — بدون ابزار اضافه</p>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-10">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-2xl border bg-card p-5 space-y-3 hover:shadow-md transition-shadow">
              <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
                <f.icon className="w-5 h-5" />
              </div>
              <h3 className="font-bold">{f.title}</h3>
              <p className="text-sm text-muted-foreground leading-7">{f.desc}</p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-10">
          {[
            { n: '۲۰۰+', l: 'قابلیت طراحی‌شده' },
            { n: '۶۰+', l: 'قابلیت ربات تلگرام' },
            { n: '۳', l: 'پنل: استاد، شاگرد، والد' },
            { n: '۱۶', l: 'ابزار هوشمند AI' },
          ].map((s) => (
            <div key={s.l} className="rounded-2xl border bg-card p-5 text-center">
              <p className="text-2xl font-extrabold text-primary">{s.n}</p>
              <p className="text-xs text-muted-foreground mt-1">{s.l}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ——— یک روز با محصول ——— */}
      <section className="bg-muted/40 border-y">
        <div className="max-w-5xl mx-auto px-4 py-14">
          <h2 className="text-2xl font-bold text-center">یک روز با دفتر کلاس</h2>
          <div className="grid md:grid-cols-2 gap-4 mt-10">
            {[
              { icon: CalendarDays, t: 'صبح', d: 'یادآوری «فردا کلاس داری» خودکار به شاگرد رفت؛ چک‌لیست قبل از کلاس برای تو ساخته شد.' },
              { icon: Bot, t: 'وسط روز', d: 'شاگرد تکلیف را از تلگرام ویس فرستاد؛ ربات تحویل را ثبت کرد و به تو اعلان داد.' },
              { icon: Brain, t: 'بعدازظهر', d: 'دستیار هوشمند از محتوای جلسهٔ آخر، آزمون ۱۰ سؤالی ساخت و به بانک اضافه کرد.' },
              { icon: Banknote, t: 'عصر', d: 'شاگرد پرداختش را با /pago اعلام کرد؛ تو یک کلیکی تایید کردی و رسید چاپی صادر شد.' },
              { icon: GraduationCap, t: 'شب', d: 'کارنامهٔ هر شاگرد با نمرات، جلسات و تحلیل پیشرفت آمادهٔ ارسال به والدین است.' },
              { icon: ShieldCheck, t: 'آخر هفته', d: 'گزارش هفتگی والدین، نمودار پیشرفت و بکاپ خودکار — همه خودکار.' },
            ].map((x) => (
              <div key={x.t} className="rounded-2xl border bg-card p-4 flex gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                  <x.icon className="w-5 h-5" />
                </div>
                <div>
                  <p className="font-bold text-sm">{x.t}</p>
                  <p className="text-sm text-muted-foreground leading-7 mt-1">{x.d}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ——— پلن‌ها ——— */}
      <section className="max-w-5xl mx-auto px-4 py-14">
        <h2 className="text-2xl font-bold text-center">پلن‌های ساده و شفاف</h2>
        <div className="grid md:grid-cols-3 gap-4 mt-10">
          {PLANS.map((p) => (
            <div
              key={p.name}
              className={`rounded-2xl border p-6 space-y-4 ${p.highlight ? 'border-primary shadow-lg relative bg-card' : 'bg-card'}`}
            >
              {p.highlight && (
                <span className="absolute -top-3 right-5 rounded-full bg-primary text-primary-foreground text-[11px] px-3 py-1 font-bold">
                  پیشنهاد ما
                </span>
              )}
              <p className="font-bold">{p.name}</p>
              <p className="text-2xl font-extrabold">{p.price}</p>
              <p className="text-xs text-muted-foreground -mt-2">{p.period}</p>
              <ul className="space-y-2.5 text-sm">
                {p.items.map((it) => (
                  <li key={it} className="flex items-start gap-2 text-muted-foreground">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    {it}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* ——— فرم دمو ——— */}
      <section id="demo" className="bg-muted/40 border-t">
        <div className="max-w-xl mx-auto px-4 py-14">
          <h2 className="text-2xl font-bold text-center">دموی رایگان بگیر</h2>
          <p className="text-center text-sm text-muted-foreground mt-3 leading-7">
            نام و شماره‌ات را بگذار؛ حداکثر یک روز کاری بعد برای هماهنگی دمو باهات تماس می‌گیریم.
          </p>
          {done ? (
            <div className="rounded-2xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 p-6 text-center mt-8 space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <p className="font-bold">درخواستت ثبت شد!</p>
              <p className="text-sm text-muted-foreground">به‌زودی برای هماهنگی دمو با تو تماس می‌گیریم. 🌱</p>
            </div>
          ) : (
            <form onSubmit={submit} className="rounded-2xl border bg-card p-6 space-y-4 mt-8">
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="l-name">نام و نام‌خانوادگی</label>
                <input
                  id="l-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="flex h-11 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
                  placeholder="مثلاً: سمیرا محمدی"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="l-phone">شمارهٔ تماس</label>
                <input
                  id="l-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="flex h-11 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
                  placeholder="۰۹۱۲…"
                  dir="ltr"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="l-note">توضیح (اختیاری)</label>
                <input
                  id="l-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="flex h-11 w-full rounded-lg border border-input bg-transparent px-3 text-sm"
                  placeholder="تعداد شاگردها، زبان تدریس و…"
                />
              </div>
              {error && <p className="text-sm text-rose-600">{error}</p>}
              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-primary text-primary-foreground h-12 text-sm font-bold hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 -rotate-45" />}
                ارسال درخواست دمو
              </button>
            </form>
          )}
        </div>
      </section>

      <footer className="border-t py-8 text-center text-xs text-muted-foreground">
        دفتر کلاس — سامانهٔ مدیریت شاگردان زبان · ساخته‌شده با ❤️ برای معلم‌های خصوصی
      </footer>
    </div>
  )
}
