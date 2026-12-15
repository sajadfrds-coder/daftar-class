import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'شرایط استفاده — دفتر کلاس',
  robots: { index: false, follow: false },
}

const sections: { title: string; body: string[] }[] = [
  {
    title: 'این چه خدماتی است؟',
    body: [
      'دفتر کلاس یک ابزار مدیریت کلاس خصوصی زبان (اسپانیایی) است: ثبت جلسات و تکالیف، ارسال چک‌لیست تکالیف به شاگردان از طریق ربات تلگرام، دریافت تحویل‌ها و گزارش پیشرفت.',
      'استفاده از خدمت برای شاگردان و خانواده‌های همان کلاس رایگان و عمومی نیست.',
    ],
  },
  {
    title: 'شرایط حساب‌ها',
    body: [
      'دسترسی هر کاربر با توکن اختصاصی خود او است؛ انتقال لینک‌ها به دیگران مجاز نیست.',
      'مسئولیت صحت اطلاعات شاگردان (نام، راه ارتباطی، تکالیف) با استاد و خود کاربران است.',
    ],
  },
  {
    title: 'تحویل تکالیف و گوگل درایو',
    body: [
      'تحویل‌ها در درایو خودِ شاگرد (در صورت اتصال) یا از داخل ربات نگه‌داری می‌شوند؛ حذف اتصال درایو در هر زمان از تنظیمات ربات ممکن است.',
      'برنامه هیچ مسئولیتی دربارهٔ محتوای فایل‌های آپلودی توسط کاربران نمی‌پذیرد؛ مالکیت فایل‌ها نزد خود کاربران می‌ماند.',
    ],
  },
  {
    title: 'پایان‌دادن به همکاری',
    body: [
      'استاد یا شاگرد می‌تواند هر زمان حذف دسترسی/داده خود را درخواست کند؛ پس از آن حساب کاربر غیرفعال و اطلاعاتش طبق سیاست حریم خصوصی حذف می‌شود.',
    ],
  },
  {
    title: 'تماس',
    body: [
      'برای پرسش دربارهٔ این شرایط، از طریق ربات تلگرام کلاس یا ایمیل پشتیبانی ثبت‌شده در صفحهٔ اجازهٔ گوگل با استاد در تماس باشید.',
    ],
  },
]

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-background py-12 px-4">
      <article className="mx-auto max-w-2xl rounded-2xl border bg-card p-8 shadow-sm leading-8">
        <h1 className="text-xl font-bold">شرایط استفاده — دفتر کلاس</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          آخرین به‌روزرسانی: زمستان ۱۴۰۵ — این سند برای صفحهٔ اجازهٔ گوگل منتشر شده است.
        </p>
        {sections.map((s) => (
          <section key={s.title} className="mt-6">
            <h2 className="text-base font-semibold">{s.title}</h2>
            <ul className="mt-2 space-y-2 list-disc pr-5">
              {s.body.map((p, i) => (
                <li key={i} className="text-sm text-muted-foreground">{p}</li>
              ))}
            </ul>
          </section>
        ))}
      </article>
    </main>
  )
}
