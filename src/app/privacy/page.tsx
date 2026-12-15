import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'سیاست حریم خصوصی — دفتر کلاس',
  robots: { index: false, follow: false },
}

const sections: { title: string; body: string[] }[] = [
  {
    title: 'چه اطلاعاتی جمع می‌شود؟',
    body: [
      'دفتر کلاس فقط اطلاعات لازم برای مدیریت کلاس زبان را نگه می‌دارد: نام و راه ارتباطی شاگردان، برنامهٔ جلسات، تکالیف، نمره‌ها و پیام‌های مرتبط با کلاس.',
      'این اطلاعات توسط استاد کلاس و برای هدف آموزشی وارد می‌شود؛ به هیچ تبلیغ‌اتی فروخته نمی‌شود و با هیچ شخص ثالثی به اشتراک گذاشته نمی‌شود.',
    ],
  },
  {
    title: 'اتصال اختیاری گوگل درایو',
    body: [
      'اگر استاد یا شاگردی درایو خود را وصل کند، اجازهٔ درخواستی فقط محدود به فایل‌هایی است که خود این برنامه می‌سازد (scope = drive.file)؛ به بقیهٔ فایل‌های درایو دسترسی وجود ندارد.',
      'توکنِ اتصال هر کاربر فقط در همین سرور نگه‌داری می‌شود و هر لحظه با دکمهٔ «قطع اتصال» قابل حذف است.',
      'تحویل تکالیف در پوشهٔ «Spanish_Academy_Homework» درایو خودِ شاگرد ذخیره می‌شود و فقط برای خواندن با جیمیل استاد هم‌رسان می‌گردد.',
    ],
  },
  {
    title: 'حقوق کاربران',
    body: [
      'هر شاگرد/والد می‌تواند با تماس با استاد، حذف یا اصلاح اطلاعات خود را درخواست کند؛ پوشهٔ تکالیف درایو نیز ملک خود شاگرد است و حذف/قطع دسترسی در هر زمان ممکن است.',
      'حذف کامل اطلاعات پس از پایان همکاری، ظرف مدت کوتاه انجام می‌شود.',
    ],
  },
  {
    title: 'تماس و پشتیبانی',
    body: [
      'برای هر سؤال دربارهٔ داده‌ها و این سیاست، از طریق ربات تلگرام کلاس یا ایمیل پشتیبانی ثبت‌شده در همین صفحهٔ اجازهٔ گوگل با استاد در تماس باشید.',
    ],
  },
]

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-background py-12 px-4">
      <article className="mx-auto max-w-2xl rounded-2xl border bg-card p-8 shadow-sm leading-8">
        <h1 className="text-xl font-bold">سیاست حریم خصوصی — دفتر کلاس</h1>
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
