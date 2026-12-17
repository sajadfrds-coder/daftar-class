# یادآور پیشرفته v2 — Advanced Reminders

## قابلیت‌های جدید (۱۵ مورد)

### ۱) Escalation — تشدید یادآور
اگر شاگرد به یادآور ۲۴س پاسخ نداد، یادآور ۱س با لحن فوری‌تر (🚨) و دکمه‌های سریع.

### ۲) Smart Timing — زمان‌بندی هوشمند
یادآورها در ساعت‌های سکوت (DND) ارسال نمی‌شوند (۲۲:۰۰ تا ۰۸:۰۰).

### ۳) No-Show Detection — تشخیص عدم حضور
۱۰ دقیقه بعد از شروع کلاس، اگر شاگرد تایید نکرده باشد:
- 🚨 هشدار فوری به استاد
- پیام «کلاس شروع شده!» به شاگرد

### ۴) Auto-Makeup Proposal — پیشنهاد خودکار جبرانی
بعد از غیبت، خودکار ۳ زمان بدون تداخل پیشنهاد می‌شود.
شاگرد روی زمان دلخواه می‌زند.

### ۵) Streak Protection — حفاظت زنجیره
اگر زنجیرهٔ تمرین ≥۳ روز در خطر است (امروز تحویل نداده):
- پیام انگیزشی ویژه با ذکر تعداد روزها
- فقط عصر (۱۸-۲۱) ارسال می‌شود

### ۶) Group Reminders — یادآور گروهی
برای کلاس‌های هم‌زمان (groupId)، پیام واحد با ذکر تعداد شرکت‌کنندگان.

### ۷) Parent Notification — اطلاع به والد
بعد از ۲ غیبت پشت سر هم، پیام به والد می‌رود.

### ۸) Pre-Class Checklist — چک‌لیست پیش از کلاس
۱۵ دقیقه قبل از هر کلاس، چک‌لیست برای استاد:
- جزوه آماده است؟
- تمرین مرور شد؟
- تکلیف جدید؟

### ۹) Post-Class Follow-up — پیگیری پس از کلاس
۲ ساعت بعد از کلاس:
- «چقدر زمان گذاشتی؟»
- پیشنهاد متن روزانه
- لینک تکالیف

### ۱۰) Re-engagement — بازگشت شاگردهای قطع‌شده
شاگردهای ≥۷ روز بی‌فعالیت:
- پیام «دوردیش!» با پیشنهاد کلاس کوتاه
- اطلاع به استاد

### ۱۱) Reminder Analytics — آمار مؤثر بودن
- تعداد یادآورهای ارسالی
- نرخ تایید شاگرد
- نرخ عدم حضور
- میانگین زمان پاسخ (دقیقه)

### ۱۲) DND Hours — ساعت‌های سکوت
۲۲:۰۰ تا ۰۸:۰۰ — یادآورها ارسال نمی‌شوند.

## فایل‌ها

| فایل | نقش |
|---|---|
| `src/lib/advanced-reminders.ts` | ماژول اصلی (۱۰ تابع) |
| `src/lib/advanced-reminder-scheduler.ts` | زمان‌بند (هر ۵ دقیقه) |
| `src/app/api/advanced-reminders/route.ts` | GET + POST (10 actions) |

## API

```
GET  /api/advanced-reminders
GET  /api/advanced-reminders?analytics=1
POST /api/advanced-reminders { action: 'auto_makeup', sessionId }
POST /api/advanced-reminders { action: 'run_now' }
POST /api/advanced-reminders { action: 'run_noshow' }
POST /api/advanced-reminders { action: 'run_escalation' }
POST /api/advanced-reminders { action: 'run_streak' }
POST /api/advanced-reminders { action: 'run_group' }
POST /api/advanced-reminders { action: 'run_parent' }
POST /api/advanced-reminders { action: 'run_checklist' }
POST /api/advanced-reminders { action: 'run_followup' }
POST /api/advanced-reminders { action: 'run_reengagement' }
```

## فعال‌سازی
در `instrumentation.ts`:
```ts
const { startAdvancedReminderScheduler } = await import('@/lib/advanced-reminder-scheduler')
startAdvancedReminderScheduler()
```

## تست
```bash
bun scripts/test-advanced-reminders.ts
```
