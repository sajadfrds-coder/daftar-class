# یادآور هوشمند جلسات — Smart Reminders

## معرفی

این ماژول یک سیستم یادآور کامل و هوشمند برای جلسات و تکالیف فراهم می‌کند:

## قابلیت‌ها

### ۱) یادآور پیش از جلسه
- **۲۴ ساعت قبل**: یادآور اولیه + درخواست تایید حضور
- **۱ ساعت قبل**: یادآور نهایی + دکمه‌های تایید/رد/پیشنهاد زمان
- **کانال‌ها**: تلگرام + ایمیل + پوش (Web Push)
- **دکمه‌های تعاملی**: ✅ میام / ❌ نمی‌تونم / 🔄 زمان دیگر

### ۲) لغو جلسه هوشمند
- درخواست **دلیل لغو** از شاگرد یا استاد
- درخواست **زمان جایگزین** پیشنهادی
- پیام لغو به **هر دو طرف** (تلگرام + ایمیل)
- ثبت دلیل در دیتابیس (confirmNote)
- **گزارش عدم حضور** به استاد با جزئیات

### ۳) زمان جایگزین
- شاگرد زمان پیشنهادی می‌فرستد
- پیام به استاد با دکمه تایید/رد
- ثبت در confirmStatus = 'resched'

### ۴) نظرسنجی پس از جلسه
- ۹۰ دقیقه بعد از پایان کلاس
- امتیاز ۱-۵ + نظر کوتاه
- دکمه «برگزار نشد» برای گزارش غیبت
- ضدتکرار با BotEvent

### ۵) یادآور تکالیف
- **۲۴ ساعت قبل از مهلت**: یادآور اولیه
- **۶ ساعت قبل**: یادآور فوری (⏰)
- تلگرام + ایمیل + لینک تحویل
- ضدتکرار با reminderCount

### ۶) خلاصهٔ صبحگاهه
- هر روز در ساعت ۸ صبح تهران
- کلاس‌های امروز، تکالیف سررسید، تحویل‌های بی‌بازبینی
- ضدتکرار روزانه با claimSettingFlag

### ۷) پیکربندی
- همهٔ تنظیمات از API قابل تغییر
- ساعت‌های یادآور، کانال‌ها، تاخیر نظرسنجی، ساعت خلاصه

## فایل‌ها

| فایل | نقش |
|---|---|
| `src/lib/smart-reminders.ts` | ماژول اصلی (۱۱ تابع) |
| `src/lib/smart-reminder-scheduler.ts` | زمان‌بند مستقل (هر ۳۰ دقیقه) |
| `src/app/api/smart-reminders/route.ts` | GET تنظیمات + POST (8 actions) |
| `src/app/api/smart-reminders/start/route.ts` | شروع زمان‌بند |

## API

### GET — تنظیمات
```
GET /api/smart-reminders
```

### POST — به‌روزرسانی تنظیمات
```json
{
  "sendEmail": true,
  "preSessionHours": [24, 1],
  "morningBriefHour": 8
}
```

### POST — لغو با دلیل
```json
{
  "action": "cancel",
  "sessionId": "abc",
  "reason": "بیماری",
  "rescheduleProposal": "شنبه ۱۰ صبح",
  "cancelledBy": "student"
}
```

### POST — پیشنهاد زمان جایگزین
```json
{
  "action": "reschedule",
  "sessionId": "abc",
  "proposedTime": "شنبه ۱۰ صبح",
  "note": "فقط شنبه‌ها"
}
```

### POST — گزارش عدم حضور
```json
{
  "action": "absence",
  "sessionId": "abc",
  "reason": "شاگرد نیامد"
}
```

### POST — اجرای دستی
```json
{ "action": "run_now" }
{ "action": "run_pre_session" }
{ "action": "run_task_reminders" }
{ "action": "run_morning_brief" }
{ "action": "run_post_survey" }
```

## تنظیمات قابل پیکربندی

| تنظیم | پیش‌فرض | توضیح |
|---|---|---|
| preSessionHours | [24, 1] | ساعت‌های یادآور پیش از جلسه |
| sendEmail | true | ارسال ایمیل |
| sendTelegram | true | ارسال تلگرام |
| sendPush | false | Web Push |
| requestConfirmation | true | درخواست تایید حضور |
| postSessionDelayMin | 90 | تاخیر نظرسنجی (دقیقه) |
| morningBriefEnabled | true | خلاصهٔ صبح |
| morningBriefHour | 8 | ساعت خلاصه |
| askCancelReason | true | درخواست دلیل لغو |
| askReschedule | true | درخواست زمان جایگزین |
| taskReminderHours | [24, 6] | یادآور تکالیف |

## فعال‌سازی
۱. در `instrumentation.ts` اضافه کن:
```ts
try {
  const { startSmartReminderScheduler } = await import('@/lib/smart-reminder-scheduler')
  startSmartReminderScheduler()
} catch (e) {
  console.error('smart-reminders scheduler start failed', e)
}
```
۲. یا از API:
```
POST /api/smart-reminders/start
```

## تست
```bash
bun scripts/test-smart-reminders.ts
```
