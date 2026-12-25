# دور ۶۰ — فاز ۴ (برش‌های ۲+۳+۴ یک‌جا): شکستن کاملِ telegram.ts به ۶ ماژول دامنه + صفر alert()

- **تاریخ:** ۲۱ آذر ۱۴۰۵ (2026-12-21)
- **جای در نقشهٔ راه:** ترتیبِ تأییدشدهٔ کاربر: فاز ۲ ← فاز ۴ ← فاز ۳ ← فاز ۵ ← فاز ۱. فاز ۲ در دورهای ۵۷–۵۸ بسته شد؛ فاز ۴ با دور ۵۹ (برش اول) آغاز شد؛ **این دور = سنگین‌ترین برشِ فاز ۴ — همهٔ باقی‌ماندهٔ شکستنِ ماژولار در یک دور.**
- **هدف فاز ۴ (قرارداد):** معماری قابل‌نگهداشت و تستِ رفتاری؛ telegram.ts ماژولار؛ i18n کامل؛ صفر alert().

---

## ۱) خلاصهٔ دور — سنگین‌ترین جابه‌جایی از ابتدای پروژه

telegram.ts تک‌فایلِ **۵۲۴۹ خطی** در پایان این دور فقط **~۲۳۱۷ خط** است (روتر + فاساد + Poll/Webhook + صف). **۳۰۰۴ خط** بدون هیچ تغییر رفتاری به ۶ ماژول تازه رفت — کپی خامِ خط‌به‌خط با اسکریپت مکانیکی (`scripts/round60_split.py`) که مرزها را دستی وریفای کرده بود؛ سپس tsc/eslint/۱۹۲ تست/بیلد.

| ماژول تازه | خطوط | قلمرو |
|---|---|---|
| `telegram-shared.ts` | ۲۷۲ | گفتگوهای باز (set/take/peek/drop + CONV_CANCEL_RE) · whoIsChat/chatAuthorized/isChatAllowedForStudent · دفترچهٔ غریبه‌ها + ضد-اسپم · گیرندهٔ فعال استاد · notifyTeacher + awardXp + hhmm + TgActionResult |
| `telegram-sessions.ts` | ۵۱۹ | تایید وقت (scon/srej/sprop) · جبرانی (mkup) · /clase · نظرسنجی جلسه (fb*) · نظرسنجی ثبت‌نام (csr) · غیبت با دلیل |
| `telegram-tasks.ts` | ۱۰۱۵ | کارت تکلیف · جزئیات/چک‌لیست (tk/tki) · تایمر · زمانِ تکلیف و زمانِ جلسه (ttime/stime) · تعویق مهلت · ورود تحویل (ent) · اثرهای جانبی تحویل (XP/نشان/والد/جفتی) · کتابخانه (res) |
| `telegram-chat.ts` | ۵۲۶ | اینباکس استاد (chatinbox/chopen) · پاسخ سریع (qr:) · گفتگوی پیوسته استاد↔شاگرد · ریپلای بومی دوطرفه |
| `telegram-media.ts` | ۴۹۰ | رسانهٔ ورودی شاگرد · فایل آزاد → استاد · تحویل رسانه‌ای تکلیف · انتخاب تکلیف برای تحویل · آپلود درایوِ شاگرد · متنِ تحویل (submit) |
| `telegram-stats.ts` | ۴۸۳ | تقویم (cal) · حضور (asistencia) · سکوت (silencio) · نکته‌ها (nota/notas) · پیشرفت/CEFR · نمودار (grafica) · خروجی اکسل + رمز |

## ۲) معماری — قیدها همان دور ۵۹، مقیاسِ بزرگ‌تر

- **فاساد بی‌شکاف:** `telegram.ts` با هشت `export *` (core + shared + ۶ دامنه) همان سطحِ صادراتِ قبلی را می‌دهد — هر ۴۱ فراخوان (satelliteها + مسیرهای API) بدون یک خط تغییر کار می‌کنند. v6 همچنان `sendSessionConfirmation/sendTaskToTelegram/parseMinutesInput/CONV_CANCEL_RE` از `@/lib/telegram` می‌گیرد و می‌گیرد.
- **یک‌طرفه بودن (قفل تست):** هیچ ماژول دامنه‌ای به telegram.ts import نمی‌کند؛ shared (کف) هیچ دامنه‌ای را نمی‌گیرد؛ تنها وابستگی بین‌دامنه‌ای مجاز media→{chat, tasks} است.
- **حلِ چرخه‌های ظاهری:**
  - `notifyTeacher`/`awardXp` هر دو در shared نشستند چون هم sessions هم tasks صدایشان می‌زنند — چرخه می‌ساخت اگر در یکی از دو دامنه می‌ماند.
  - `handleSubmitText` از «واحد تکلیف» به media رفت چون `maybeUploadToStudentDrive` را صدا می‌زند — اینجا چرخهٔ tasks↔media قطع شد.
  - `TgActionResult` (نوعِ نتیجه) به shared رفت (sessions و tasks هر دو برمی‌گردانندش).
- **تک‌نمونه ماندن وضعیت:** conversations map، نقشه‌های غریبه، ضد-اسپم، PendingMedia، pendingStamp — هر کدام فقط در یک ماژول زندگی می‌کنند؛ همه از همان یک نمونه استفاده می‌کنند (قفل رفتاریِ تست: `facade.dropConversation === shared.dropConversation`).

## ۳) قفل‌های تازه (۱۲ تست — مجموع ۱۹۲ سبز)

`round60-phase4-split.test.ts`:
- فاساد کامل (هشت export *)؛
- یک‌طرفه بودن لایه‌ها (۶ ماژول × عدم-import از روتر)؛
- جهت وابستگی‌ها (media→chat+tasks؛ بقیه فقط shared/core)؛
- **رفتاری:** parseMinutesInput (۹ حالت: ارقام فارسی/ساعت و نیم/2h)، jalaliMonthRange (پیوستگی بازه‌ها + برچسب جلالی)، CONV_CANCEL_RE (۶ واژهٔ پذیرفته + ۲ رد)، تک‌نمونه‌بودنِ وضعیتِ گفتگو؛
- ساختاری: هر هندلر در ماژول خودش + روتر لاغر (زیر ۲۴۰۰ خط) + دیسپچ روتر پابرجا؛
- **صفر alert()**: دو فایل UI بدون alert و با toast.

آپدیت قفل‌های قدیمی (بدون تغییر مقدار — فقط آدرس فایل): round54-owner (chatAuthorized→shared، handleMakeupConfirm→sessions، mfstart→media)، round57-phase2 (handleSessionTimeText/recordSessionPractice/شاخهٔ askTaskTime→tasks؛ BOT_MODULES += ۶ ماژول تازه — اسکنِ پوششِ callback‌ها حالا دامنه‌های تازه را هم می‌پوشاند).

## ۴) i18n — پاک‌سازی alert() خام (آیتم پایانی فاز ۴)

۵ alert() آخر حذف شد و با الگوی استانداردِ خانه (`useToast` + variant destructive) جایگزین — همان شکلی که student-view از قبل داشت:
- `student-extras.tsx`: چهار catch (شروع آزمون، تحویل آزمون، عملیات فلش‌کارت، ثبت پرداخت)
- `parent-finance.tsx`: catch ارسال پیام والد

## ۵) گیت‌ها و استقرار

| گیت | نتیجه |
|---|---|
| tsc --noEmit | سبز |
| eslint . --max-warnings 0 | سبز |
| bun test | **۱۹۲/۱۹۲** |
| next build (standalone) | سبز |
| استقرار + /api/ping | `ok:true, db:true, queue:0` — `[scheduler] fast jobs started` در لاگ |

## ۶) وضعیت فاز ۴ پس از این دور

- ✔ شکستن telegram.ts به ماژول‌های router/handlers/media — **کامل شد** (۵۲۴۹ → ~۲۳۱۷؛ ۷ ماژول با مرزهای یک‌طرفه).
- ✔ صفر alert() — بسته شد.
- ✅ باقی‌مانده: تست رفتاری UI و مسیرهای API حیاتی (testing-library/Playwright)؛ انتقال آمار سنگین گزارش‌ها به SQL؛ i18n دوزبانهٔ کامل + فارسی‌سازی خطاهای خام.
