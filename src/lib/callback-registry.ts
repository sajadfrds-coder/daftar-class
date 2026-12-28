/**
 * ————————————————————————————————————————————————
 *  رجیستری انطباقِ تولید↔هندلر callback — فاز ۲ (دور ۵۷)
 * ————————————————————————————————————————————————
 *
 *  مسئلهٔ کلاسیکِ «دکمهٔ مرده»: صفحه/ماژولی دکمه می‌فرستد ولی هیچ دیسپچری برایش
 *  وجود ندارد و کاربر «دکمه‌ای پیدا نشد / صفحه پیدا نشد» می‌گیرد. شواهد در این
 *  پروژه: mn:tnotifs و mn:bcalmonth و ttime:<sessionId> (دور ۵۷ هر سه بسته شد).
 *
 *  این رجیستری «قرارداد» است بین دو طرف:
 *   • produces  — پیشوند خانواده یا مقدار کاملی که ربات «می‌فرستد»
 *   • routedIn — فایل دیسپچری که باید مسیرش را داشته باشد
 *   • marker   — نشانهٔ متنی که باید عیناً در آن فایل باشد
 *
 *  قفل تستِ همراه (round57-phase2-registry.test.ts) دو جهت را می‌سنجد:
 *   ۱. پوشش — هر callbackData تولیدشده در ماژول‌های ربات باید با یکی از این
 *      پیشوندها پوشانده شود؛ دکمهٔ تازهٔ ثبت‌نشده = شکستِ CI (قبل از عرضه).
 *   ۲. مسیر — برای هر ردیف، marker باید واقعاً در فایل دیسپچر موجود باشد.
 *
 *  محدودیتِ صادقانه: دکمه‌هایی که با تابع‌کمک (B() و navRows) ساخته می‌شوند
 *  در اسکنِ پوشش دیده نمی‌شوند؛ برای همان‌ها فقط «قفل مسیر» فعال است.
 *  دکمهٔ تازه که می‌سازی؟ تولیدش را اینجا ثبت کن و هندلرش را بساز — همین.
 */

export interface BotCallbackRoute {
  /** پیشوند خانواده یا مقدار کامل callback_data که ربات می‌فرستد */
  produces: string
  /** فایل دیسپچر — مسیر نسبی از ریشهٔ repo */
  routedIn: string
  /** نشانهٔ متنی که باید عیناً در فایل دیسپچر وجود داشته باشد */
  marker: string
  /** یادداشت یک‌خطی */
  note?: string
}

const TG = 'src/lib/telegram.ts'
const V5 = 'src/lib/telegram-v5.ts'
const V6 = 'src/lib/telegram-v6.ts'

export const BOT_CALLBACK_ROUTES: BotCallbackRoute[] = [
  // ——— هستهٔ telegram.ts ———
  { produces: 'noop', routedIn: TG, marker: "data === 'noop'", note: 'دکمهٔ بی‌کنش — فقط بستن چرخش' },
  { produces: 'myid', routedIn: TG, marker: "data === 'myid'", note: 'آیدی عددی — پل فعال‌سازی شاگرد' },
  { produces: 'dbg', routedIn: TG, marker: "data === 'dbg'", note: 'دور ۶۳ — پنل تشخیص سلامت ربات (فقط مالک/استاد) — به‌روزرسانی گزارش /debug' },
  { produces: 'mn:', routedIn: TG, marker: 'mnm = /^mn:([a-z][a-z0-9_]*)', note: 'روتر منوی تو-در-تو — regex در telegram.ts، صفحات در bot-menu' },
  { produces: 'gdrive:disconnect', routedIn: TG, marker: "data === 'gdrive:disconnect'", note: 'قطع اتصال درایو شخصی شاگرد' },
  { produces: 'pt:', routedIn: TG, marker: 'ptm = /^pt:([A-Za-z0-9_-]+):([a-z]+)$/', note: 'تاگل دسترسی شاگرد (استاد)' },
  { produces: 'ptall:', routedIn: TG, marker: 'ptam = /^ptall:([A-Za-z0-9_-]+):(on|off)$/', note: 'همهٔ دسترسی‌ها روشن/خاموش' },
  { produces: 'ft:', routedIn: TG, marker: 'ftm = /^ft:([a-z]+)$/', note: 'قابلیت‌های ربات روشن/خاموش' },
  { produces: 'tasks', routedIn: TG, marker: "data === 'tasks' || data === 'help' || data === 'clase'", note: 'دکمه‌های اصلی شاگرد' },
  { produces: 'help', routedIn: TG, marker: "data === 'tasks' || data === 'help' || data === 'clase'", note: 'دکمه‌های اصلی شاگرد' },
  { produces: 'clase', routedIn: TG, marker: "data === 'tasks' || data === 'help' || data === 'clase'", note: 'دکمه‌های اصلی شاگرد' },
  { produces: 'progreso', routedIn: TG, marker: "data === 'progreso'", note: 'پیشرفت شاگرد' },
  { produces: 'grafica', routedIn: TG, marker: "data === 'grafica'", note: 'نمودار پیشرفت' },
  { produces: 'asistencia', routedIn: TG, marker: "data === 'asistencia'", note: 'حضور و غیاب' },
  { produces: 'notas', routedIn: TG, marker: "data === 'notas'", note: 'یادداشت‌های شاگرد (اصلاحِ برچسبِ دور ۸۴ — «نمره‌ها» نادرست بود)' },
  { produces: 'notanew', routedIn: TG, marker: "data === 'notanew'", note: 'نکتهٔ تازه شاگرد' },
  { produces: 'notaswipe', routedIn: TG, marker: "data === 'notaswipe'", note: 'پاک‌کردن نکته‌ها' },
  { produces: 'biblioteca', routedIn: TG, marker: "data === 'biblioteca'", note: 'کتابخانه' },
  { produces: 'entregar', routedIn: TG, marker: "data === 'entregar'", note: 'تحویل تکلیف' },
  { produces: 'silencio', routedIn: TG, marker: "data === 'silencio'", note: 'حالت سکوت' },
  { produces: 'silencio:', routedIn: TG, marker: 'silq = /^silencio:(\\d+)$/', note: 'ساعت‌های سریع سکوت' },
  { produces: 'menu:', routedIn: TG, marker: "data === 'menu:main' || data === 'menu:more'", note: 'منوی اصلی/بیشتر — ویرایش درجا' },
  { produces: 'chatinbox', routedIn: TG, marker: "data === 'chatinbox'", note: 'اینباکس گفتگوهای استاد' },
  { produces: 'chopen:', routedIn: TG, marker: 'chom = /^chopen:(.+)$/', note: 'بازکردن گفتگوی شاگرد' },
  { produces: 'chseen', routedIn: TG, marker: "data === 'chseen'", note: 'خوانده‌شده علامت گفتگو' },
  { produces: 'teacher_chat_end', routedIn: TG, marker: "data === 'teacher_chat_end'", note: 'پایان گفتگوی استاد-شاگرد' },
  { produces: 'logchset:', routedIn: TG, marker: 'lset = /^logchset:(.+)$/', note: 'تنظیم کانال لاگ' },
  { produces: 'logchno', routedIn: TG, marker: "data === 'logchno'", note: 'ردکردن تنظیم کانال لاگ' },
  { produces: 'cal:', routedIn: TG, marker: 'calm = /^cal:(-?\\d+)$/', note: 'صفحه‌بندی تقویم' },
  { produces: 'tk:', routedIn: TG, marker: 'tkm = /^tk:(.+)$/', note: 'جزئیات تکلیف' },
  { produces: 'tki:', routedIn: TG, marker: 'tkim = /^tki:(.+)$/', note: 'تیک آیتم تکلیف' },
  { produces: 'ttstart:', routedIn: TG, marker: 'tts = /^ttstart:(.+)$/', note: 'شروع تایمر تکلیف' },
  { produces: 'ttstop:', routedIn: TG, marker: 'ttp = /^ttstop:(.+)$/', note: 'توقف تایمر تکلیف' },
  { produces: 'treqext:', routedIn: TG, marker: 'exm = /^treqext:(.+)$/', note: 'درخواست تمدید مهلت' },
  { produces: 'extok:', routedIn: TG, marker: 'exok = /^extok:(.+):(\\d+)$/', note: 'تأیید تمدید' },
  { produces: 'extno:', routedIn: TG, marker: 'exno = /^extno:(.+)$/', note: 'رد تمدید' },
  { produces: 'ent:', routedIn: TG, marker: 'entm = /^ent:(.+)$/', note: 'ورود به جریان تحویل تکلیف' },
  { produces: 'res:', routedIn: TG, marker: 'resm = /^res:(.+)$/', note: 'نتیجه/جزئیات تحویل' },
  { produces: 'reply:', routedIn: TG, marker: 'repm = /^reply:(.+)$/', note: 'پاسخ استاد به گفتگو' },
  { produces: 'fb1:', routedIn: TG, marker: 'fbm = /^fb([1-5]):(.+)$/', note: 'امتیاز بازخورد ۵ستاره — ۱' },
  { produces: 'fb3:', routedIn: TG, marker: 'fbm = /^fb([1-5]):(.+)$/', note: 'امتیاز بازخورد ۵ستاره — ۳' },
  { produces: 'fb4:', routedIn: TG, marker: 'fbm = /^fb([1-5]):(.+)$/', note: 'امتیاز بازخورد ۵ستاره — ۴' },
  { produces: 'fb5:', routedIn: TG, marker: 'fbm = /^fb([1-5]):(.+)$/', note: 'امتیاز بازخورد ۵ستاره — ۵' },
  { produces: 'fbq:', routedIn: TG, marker: 'fbqm = /^fbq:(.+)$/', note: 'شروع پرسش بازخورد' },
  { produces: 'fbno:', routedIn: TG, marker: 'fbnm = /^fbno:(.+)$/', note: 'بی‌میلی به بازخورد' },
  { produces: 'ff:1', routedIn: TG, marker: "data === 'ff:1'", note: 'فوروارد فایل به استاد' },
  { produces: 'scon:', routedIn: TG, marker: 'sm = /^s(con|rej|prop):(.+)$/', note: 'تایید وقت کلاس' },
  { produces: 'srej:', routedIn: TG, marker: 'sm = /^s(con|rej|prop):(.+)$/', note: 'رد وقت کلاس' },
  { produces: 'sprop:', routedIn: TG, marker: 'sm = /^s(con|rej|prop):(.+)$/', note: 'پیشنهاد زمان کلاس' },
  { produces: 'mkup:', routedIn: TG, marker: 'mkupm = /^mkup:([^:]+):(.+)$/', note: 'تایید زمان جبرانی' },
  { produces: 'ttime:', routedIn: TG, marker: 'tm = /^t(time|min|custom):(.+)$/', note: 'پرسش زمان تکلیف' },
  { produces: 'tmin:', routedIn: TG, marker: 'tm = /^t(time|min|custom):(.+)$/', note: 'دکمهٔ سریع زمان تکلیف' },
  { produces: 'tcustom:', routedIn: TG, marker: 'tm = /^t(time|min|custom):(.+)$/', note: 'عدد دلخواه زمان تکلیف' },
  { produces: 'stime:', routedIn: TG, marker: 'stm = /^stime:(.+)$/', note: 'دور ۵۷ — زمان تمرین پس از کلاس (جلسه)' },
  { produces: 'smin:', routedIn: TG, marker: 'smnm = /^smin:([^:]+):(\\d+)$/', note: 'دور ۵۷ — دکمهٔ سریع زمان جلسه' },
  { produces: 'scustom:', routedIn: TG, marker: 'scm = /^scustom:(.+)$/', note: 'دور ۵۷ — عدد دلخواه زمان جلسه' },
  { produces: 'tick:', routedIn: TG, marker: '/^tick:(go|view|reply|close):/', note: 'تیکتینگ — فیلتر/جزئیات/پاسخ/بستن' },
  { produces: 'np:', routedIn: TG, marker: '/^np(all)?:/', note: 'ماتریس اعلان شاگرد' },
  { produces: 'npall:', routedIn: TG, marker: '/^np(all)?:/', note: 'همهٔ اعلان‌های شاگرد روشن/خاموش' },
  { produces: 'tks:', routedIn: TG, marker: 'tkt = /^(tks|tku|ticki):([a-z]+)$/', note: 'انتخاب موضوع تیکت' },
  { produces: 'tku:', routedIn: TG, marker: 'tkt = /^(tks|tku|ticki):([a-z]+)$/', note: 'انتخاب فوریت تیکت' },
  { produces: 'ticki:', routedIn: TG, marker: 'tkt = /^(tks|tku|ticki):([a-z]+)$/', note: 'انتخاب اهمیت تیکت' },
  { produces: 'tn:', routedIn: TG, marker: 'tnp = /^tn:([a-zA-Z]+)$/', note: 'ماتریس اعلان استاد' },
  { produces: 'csr:', routedIn: TG, marker: 'csr = /^csr:(\\d):([a-zA-Z0-9]+)$/', note: 'امتیاز نظرسنجی ثبت‌نام' },
  { produces: 'csmenu', routedIn: TG, marker: "data === 'csmenu'", note: 'گزارش نظرسنجی ثبت‌نام' },
  { produces: 'driveck', routedIn: TG, marker: "data === 'driveck'", note: 'وضعیت درایو استاد' },
  { produces: 'qr:', routedIn: TG, marker: 'qrm = /^qr:(.+):(\\d+)$/', note: 'QR ورود — تأیید (ساخته‌شده با تابع‌کمک)' },
  { produces: 'menu:chatcontinue', routedIn: TG, marker: "data === 'menu:chatcontinue'", note: 'ادامهٔ گفتگو از منو (ساخته‌شده با تابع‌کمک)' },

  // ——— ماژول v5 ———
  { produces: 'v5m:', routedIn: V5, marker: 'tm = /^v5m:(.+)$/', note: 'مرورگر پیام‌های استاد v5' },
  { produces: 'v5cancel', routedIn: V5, marker: "data === 'v5cancel'", note: 'لغو جریان v5' },
  { produces: 'v5pago', routedIn: V5, marker: "data === 'v5pago'", note: 'پنل پرداخت v5' },
  { produces: 'v5tj', routedIn: V5, marker: "data === 'v5tj'", note: 'فلش‌کارت v5' },
  { produces: 'v7diario', routedIn: V5, marker: "data === 'v7diario'", note: 'متن روزانه' },
  { produces: 'tjflip:', routedIn: V5, marker: 'tjf = /^tjflip:(.+)$/', note: 'قلاب فلش‌کارت' },
  { produces: 'tjok:', routedIn: V5, marker: 'tjr = /^tj(ok|no):(.+)$/', note: 'فلش‌کارت بلد' },
  { produces: 'tjno:', routedIn: V5, marker: 'tjr = /^tj(ok|no):(.+)$/', note: 'فلش‌کارت باید مرور شود' },
  { produces: 'payok:', routedIn: V5, marker: 'pok = /^pay(ok|no):(.+)$/', note: 'تایید پرداخت (تولید در v6)' },
  { produces: 'payno:', routedIn: V5, marker: 'pok = /^pay(ok|no):(.+)$/', note: 'رد پرداخت (تولید در v6)' },
  { produces: 'dtok:', routedIn: V5, marker: 'dt = /^dt(ok|regen|no):([a-zA-Z0-9]+)$/', note: 'تایید کد راه‌اندازی (ساخته‌شده با تابع‌کمک)' },
  { produces: 'dtregen:', routedIn: V5, marker: 'dt = /^dt(ok|regen|no):([a-zA-Z0-9]+)$/', note: 'بازسازی کد راه‌اندازی' },
  { produces: 'dtno:', routedIn: V5, marker: 'dt = /^dt(ok|regen|no):([a-zA-Z0-9]+)$/', note: 'رد کد راه‌اندازی' },

  // ——— ماژول v6 ———
  { produces: 'v6:', routedIn: V6, marker: "data.startsWith('v6:')", note: 'پنل مدیریت استاد v6 — همهٔ v6:*' },
  { produces: 'v6:review', routedIn: V6, marker: "data === 'v6:review'", note: 'دور ۸۴ — صفٔ بازبینیِ تحویلی‌ها در ربات' },
  { produces: 'v6:tchk:', routedIn: V6, marker: '/^v6:tchk:(.+)$/', note: 'دور ۸۴ — ثبتِ بررسی از صفٔ بازبینی + اعلانِ مقاومِ شاگرد' },
  { produces: 'v6:tret:', routedIn: V6, marker: '/^v6:tret:(.+)$/', note: 'دور ۸۴ — برگشت برای اصلاح از ربات + یادداشتِ اصلاح' },
  { produces: 'v6fin', routedIn: V6, marker: "data === 'v6fin'", note: 'مالی کلاس (بدون دونقطه — پیش از گارد v6:)' },
]

/** پیشوندهای ثبت‌شده به‌صورت مرتب — برای جست‌وجوی سریع */
export function knownCallbackPrefixes(): string[] {
  return BOT_CALLBACK_ROUTES.map((r) => r.produces)
}

/**
 * آیا یک callback_data با رجیستری پوشانده می‌شود؟ (ابزارِ عیب‌یابی/آینده).
 * پوشش یعنی: یا برابرِ مقدار کامل است یا (برای خانواده‌های «پیشوند:») با آن شروع می‌شود.
 */
export function isKnownCallbackData(data: string): boolean {
  return BOT_CALLBACK_ROUTES.some(
    (r) => data === r.produces || (r.produces.endsWith(':') && data.startsWith(r.produces))
  )
}
