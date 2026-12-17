# گزارش ممیزی ۱۰ میکرو-ایجنت — دیباگ کامل کد (دور ۲۱، 2026-12-14)

تولیدشده با ۱۰ عامل ممیزی موازی روی کل کد. فقط تحقیق؛ هیچ فایلی تغییر نکرده.
اولویت‌ها: 🔴 فوری / 🟠 مهم / 🟡 جزئی
⚠️ هشدار برای ایجنت‌های بعدی: در خروجی متنی این محیط، دنبالهٔ `[حرف]` (مثل `[h` و `[m`) گاهی از اسنیپت‌ها بلعیده می‌شود. هر ادعای «سینتکس شکسته» را قبل از فیکس با `od -c` راستی‌آزمایی کنید — دو مورد از ادعاهای بحرانی این ممیزی همین‌طور رد شد.

## ۱. دکمه‌ها (agent #1)
- 🟠 `academy-view.tsx:353,331,358,399` — دکمه‌های toggle/حذف بدون `disabled={busy}` → دابل‌کلیک دو درخواست می‌فرستد.
- 🟠 `exams-view.tsx:167,222,283` — دکمه‌های حذف آزمون/سؤال/نمره بدون disabled → درخواست تکراری.
- 🟠 `student-extras.tsx:735` — حذف فلش‌کارت بدون گارد busy.
- 🔴 `tasks-view.tsx:1585-1595` — `saveTemplate` بدون state busy → دو POST موازی، **قالب تکراری در DB**.
- 🟠 `students-view.tsx:1873` — `cycleSessionStatus` بدون disabled → دابل‌کلیک دو پله می‌چرخاند.
- تایپ‌چک src صفر خطا؛ payload همهٔ فراخوانی‌ها با routeها منطبق؛ هیچ دکمهٔ مرده‌ای نیست.

## ۲. مودال‌ها/پنجره‌ها (agent #2)
- 🔴 `tasks-view.tsx:1354-1385,1841,1443` — بعد از ساخت تکلیف، مودال «تکلیف جدید» باز می‌ماند و مودال «ارسال» روی آن باز می‌شود؛ بستنِ بالایی، مودال خالی زیرین باقی می‌گذارد. فیکس: `onClose()` در پایان `handleCreate`.
- 🟠 `ui/dialog.tsx:72` و `ui/sheet.tsx:75` — دکمهٔ X با `right-4` در RTL با عنوان تداخل می‌کند → `end-4`.
- 🟠 `students-view.tsx:1522` — Sheet پروندهٔ شاگرد `side="left"` در RTL برعکس است → `side="right"`.
- 🟠 `tasks-view.tsx:1444` — فرم تکلیف جدید بدون `max-h/overflow` → دکمهٔ ساخت از دید خارج می‌شود.
- 🔴 `qr-dialog.tsx:59` — خطای QR با `.catch(()=>setQrUrl(null))` بلعیده می‌شود → اسپینر ابدی.
- 🟠 `catch{}` های بی‌صدا: ارسال گروهی ایمیل (1425)، آپلود پیوست (1344)، منابع (150)، تحلیل (429).
- 🟠 `finance-view.tsx` دیالوگ‌های مالی بدون `<form>` و بدون اعتبارسنجی `amount>0`.

## ۳. پنل‌های اصلی (agent #3)
- 🔴 اکثر نماها (`dashboard`, `students-view`, `tasks-view`, `reports-view`, `finance-view`) بدون شاخهٔ isError → خطای سرور = اسکلتون/اسپینر بی‌پایان. فقط analytics/academy حالت خطا دارند.
- 🔴 `exams-view.tsx:69-77` و `academy-view` — queryFn بدون `if (!r.ok) throw` → خطای ۵۰۰ به «لیست خالی» تبدیل می‌شود.
- 🟠 `teacher-app.tsx:402` — تب فعال در URL نیست؛ F5/Back به داشبورد برمی‌گردد.
- 🟠 `exams-view.tsx:244` — `grades.data!.students.map` ریسک کرش.
- 🟡 دو پنل موازی: analytics و reports همپوشان؛ پرونده (Sheet) و پروفایل (Dialog) شاگرد دو مسیر موازی.

## ۴. زیرپنل‌ها/تب‌ها (agent #4)
- 🔴 `parent-finance.tsx:122-124` — لینک «مشاهدهٔ کارنامه» در حالت خانواده `p=familyKey` می‌فرستد ولی route فقط `s/p/studentId` می‌فهمد → **همیشه 404**.
- 🟠 `teacher-app.tsx:549-560` — رندر تب بدون چک `visibleTabs` → تب غیرمجاز بعد از تغییر دسترسی همچنان رندر می‌شود.
- 🟠 `parent-view.tsx:26,151` — انتخاب فرزند با اندیس و `key={c.name}` → انتخاب غلط/کلید تکراری.
- 🟠 `teacher-app.tsx:318-357` — نتیجهٔ جست‌وجوی سراسری فقط tab را می‌برد؛ id دور ریخته می‌شود.
- 🟠 `exams-view.tsx:611`, `academy-view.tsx:522` — id شاگرد اولیه با snapshot قفل می‌شود.
- 🟠 `student-extras.tsx:79-82` — اگر دسترسی بخش فعال حذف شود، بدنهٔ خالی بدون fallback.
- 🟡 `ai-view.tsx:879,983` — fallback `studentId || students[0]?.id` ناسازگار با state.

## ۵. فرم‌ها و اعتبارسنجی (agent #5)
- ⛔ (رد شده — false positive) `finance-view.tsx:515` و `schema.prisma:629,640`: ادعای سینتکس شکسته با `od -c` رد شد؛ فایل‌ها سالم‌اند (artifact نمایش `[h`/`[m` در خروجی متنی).
- 🔴 ارقام فارسی در فرم‌های مالی/نمره با `replace(/[^0-9]/g,'')` بی‌صدا حذف می‌شوند — فقط students-view تبدیل دارد. فیکس: util مشترک `normalizeDigits`.
- 🟠 `new-session.tsx:57` — `parseInt('۶۰')→NaN` بی‌صدا به مدت پیش‌فرض fallback.
- 🟠 سرور: `students/route.ts:37,41` و `students/[id]/route.ts:45,66` — ورودی فارسی بی‌صدا → null؛ PATCH نام خالی را ذخیره می‌کند.
- 🟠 `rbac.ts:68-75` — خطای خام Prisma (P2002/P2003/P2025) با متن انگلیسی 500 به toast می‌رسد.
- 🟠 `tasks/[id]/route.ts:76` — quality بدون بازهٔ 0..5 و NaN-safe نیست؛ `grades/route.ts:79` — score > maxScore چک نمی‌شود.
- 🟠 `finance/route.ts:110,164,194,236` — `new Date(...)` بدون چک isNaN (برخلاف sessions).
- 🟠 PayDialog فیلد dueAt ندارد ولی سرور قسط را بدون سررسید فوراً «پرداخت‌شده» ثبت می‌کند → گزارش درآمد گمراه‌کننده.
- 🟡 `settings-view.tsx:434,660` toggleهای optimistic با `.catch(()=>{})`؛ `offline-queue.ts:25,31` شکست localStorage بی‌صدا.

## ۶. جدول‌ها و لیست‌ها (agent #6)
- 🔴 حذف‌های مخرب بدون تأیید: آزمون (با همهٔ سؤالات)، تکلیف، پرداخت، پکیج، هزینه، گروه، منبع، لغت — فقط حذف شاگرد AlertDialog دارد.
- 🟠 `finance-view.tsx:328` و `exams-view.tsx:210` — `slice(0,60/100)` بی‌صدا؛ رکوردهای بعدی هرگز دیده نمی‌شوند؛ pagination.tsx بلااستفاده.
- 🟠 `new-session.tsx:334-364` و `resources-view.tsx:229-237` — کلید اندکسی در چک‌لیست قابل حذف → جابه‌جایی state بین ردیف‌ها (الگوی درست در tasks-view:73 موجود).
- 🟠 گارد ناسازگار: `(x.data?.entries || []).map` کنار `x.data?.entries.length === 0` بدون `?.` → ریسک TypeError (academy-view:338/364/407، exams-view:195/229/289).
- 🟡 `parent-view.tsx:316` کلید ترکیبی با اندیس؛ `reports-view.tsx:402` fallback رتبه با اندیس ستون مرتب‌شده.
- نکتهٔ مثبت: مرتب‌سازی فارسی با localeCompare('fa') و empty-stateها تقریباً کامل.

## ۷. آنلاین بودن ربات (agent #7)
- 🔴 `telegram.ts:3034-3037,2212-2217` — offset **قبل از پردازش** ذخیره می‌شود → کرش وسط دسته = پیام‌های گم‌شده. فیکس: ack-after-process.
- 🔴 `telegram.ts:2352` — `removeWebhook` آفست را صفر می‌کند → سوئیچ اضطراری = **پاسخ دوبل به ۲۴ ساعت پیام**.
- 🔴 `telegram-ha.ts:158-169` — مسابقهٔ رله/پردازش محلی بدون dedupe (update_id) → پاسخ دوبل.
- 🟠 پنجرهٔ مرگی «نه Poll نه Webhook» با کش ۶۰ثانیه‌ای webhookActiveLive.
- 🟠 `telegram.ts:3008` — حلقهٔ poll بدون backoff روی ETIMEDOUT؛ 429 فقط در sendMessage و فقط ≤30s پوشش دارد.
- 🟠 `telegram-ha.ts:61-79` — سلامت رله فقط `/api/ping` را می‌سنجد؛ مسیر واقعی send-proxy→تلگرام probe نمی‌شود.
- 🟠 `telegram.ts:2984-2991`, `telegram-ha.ts:282-291` — تایمرها بدون گارد globalThis (برخلاف scheduler) → در هات‌ریلود دو حلقهٔ موازی و جنگ 409.
- 🟠 `telegram.ts:50` — DEFAULT_RELAY_URL هاردکد به URL سندباکسِ منقضی‌شدنی.
- 🟡 `telegram.ts:88-91` — بدون `TELEGRAM_ENC_KEY`، توکن با کلید پیش‌فرضِ سورس رمز می‌شود (fail-fast بهتر است).
- 🟡 مقایسهٔ secret با `!==` به‌جای timingSafeEqual در سه نقطه.
- نکتهٔ مثبت: حلقهٔ poll و پردازش آپدیت‌ها try/catch درست دارند و نمی‌میرند.

## ۸. دسترسی و دستورات ربات (agent #8)
- 🔴 `telegram.ts:4474` — **پیش‌پاسخ global به هر callback** → همهٔ toastهای بعدی («🔒 فقط استاد»، «ثبت شد»، ...) با QUERY_ID_INVALID بی‌صدا شکست می‌خورند؛ کل سیستم toast ربات عملاً خاموش است.
- 🔴 `telegram-v6.ts:266` — دستور متنی `/finanzas` گیت دسترسی «مالی» را دور می‌زند (دکمه دارد، دستور ندارد).
- 🔴 `telegram-v5.ts:264-268` — دکمهٔ `v5pago` بدون گیت `finanzas` (دستور `/pago` دارد).
- 🟠 `telegram.ts:1753-1756` (و srej/sprop، fb1-5، silencio) — پاسخ «نتیجه» قبل از چک دسترسی.
- 🟠 `telegram-v5.ts:454-481` — flipCard/gradeCard بدون چک مالکیت کارت → دستکاری SRS شاگرد دیگر.
- 🟠 `telegram-v6.ts:257-262` — Map `v6states` با منو پاک نمی‌شود → کاربر ۱۲ دقیقه در فلوی نیمه‌کاره گیر می‌کند.
- 🟠 `api/telegram/route.ts:347-350,393-396` — broadcast/poll رکوردهای legacy با `telegramChatId:"null"` را فیلتر نمی‌کنند.
- 🟡 `telegram.ts:996` — callback بدون chat.id بی‌پاسخ (ساعت‌شنی ابدی)؛ `telegram.ts:941-961` dedupe فقط حافظه‌ای؛ `pin_check` بدون سقف تلاش.

## ۹. API routes (agent #9)
- 🔴 `copy-schedule/route.ts:43` — `7*60*60*1000` = **۷ ساعت نه ۷ روز** → «کپی به هفتهٔ بعد» روی خود جلسات اصلی می‌افتد.
- ⛔ (رد شده — false positive، ادغام در بند ۵) schema.prisma سالم است.
- 🔴 نشتی بین-اساتیدی (بدون فیلتر teacherId): `daily-texts` (GET+PATCH+DELETE)، `handouts` (GET+PATCH+DELETE)، `export` (کل داده + backup)، `ai` (پرامپت‌ها و نام همهٔ شاگردها).
- 🔴 `reset/route.ts:17-33` — `student.deleteMany()` بدون شرط؛ هر استاد عادی کل آموزشگاه را پاک می‌کند.
- 🔴 `files/[name]/route.ts` — GET عمومی بدون احراز هویت → تحویلی‌ها و صداهای شاگردها با حدس نام فایل.
- 🟠 `sessions/route.ts` و `tasks/[id]/route.ts` — چک مالکیت شاگرد/تکلیف نسبت به استاد جاری جا افتاده.
- 🟠 عملیات چندمرحله‌ای بدون `$transaction`: finance add_package، tasks/[id] (3 write)، copy-schedule گروهی، auth انتقال شاگردها.
- 🟠 `rbac.ts:72-74` — پیام خام exception در پاسخ 500.

## ۱۰. RTL و UX (agent #10)
- 🟠 `charts.tsx:58` — محور Y نمودار پیشرفت بدون `faTick` (بقیهٔ نمودارها دارند).
- 🟠 جداکنندهٔ هزارگان غربی `,` در مبالغ فارسی (parent-finance:92+، student-extras:793+، finance-view:69، academy-view:61) → `٬`.
- 🟠 `ui/toast.tsx:19,28` — موقعیت/انیمیشن خروج توست در RTL برعکس.
- 🟡 chevronهای shadcn بدون آینه RTL (dropdown/context-menu فعال‌اند)؛ sr-onlyهای انگلیسی (Close/Previous/Next)؛ tooltip نمودار Pie بدون ارقام فارسی؛ `dashboard.tsx:227` ArrowLeft ناهمگون.

## جمع‌بندی اولویت‌دار (Top 10 برای رفع فوری)
1. copy-schedule: ۷ ساعت به‌جای ۷ روز (🔴)
2. پیش‌پاسخ global callback در ربات = toastهای خاموش (🔴)
3. `/finanzas` و `v5pago` بدون گیت دسترسی (🔴)
4. offset ربات: ack-after-process + عدم صفر کردن در removeWebhook (🔴)
5. نشتی بین-اساتیدی: daily-texts، handouts، export/backup، ai، reset (🔴)
6. `/api/files` عمومی بدون احراز (🔴)
7. لینک کارنامهٔ خانواده 404 (🔴)
8. isError + `r.ok` در queryFnها؛ مودال خالی پس از ساخت تکلیف؛ اسپینر ابدی QR (🔴)
9. normalizeDigits مشترک + نگاشت خطای Prisma در errorResponse (🟠)
10. تأیید حذف برای رکوردهای مخرب + globalThis برای تایمرهای ربات (🟠/🔴)

مثبت: تایپ‌چک src پاک، payloadها با routeها منطبق، RTL ریشه‌ای درست، Jalali/فارسی‌سازی سیستماتیک، معماری HA ربات بالغ، invalidateها کامل.
