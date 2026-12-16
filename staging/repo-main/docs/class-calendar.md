# تقویم محتوایی کلاس‌ها — Class Calendar Manager

## معرفی

این ماژول یک تقویم یکپارچه برای مدیریت همهٔ کلاس‌های آموزشگاه فراهم می‌کند.
استاد می‌تواند در یک نگاه تمام جلسات روز/هفته/ماه را ببیند و وضعیت هر کدام را تیک بزند.

## قابلیت‌ها

- ✅ **نمایش تقویم روزانه/هفتگی/ماهانه** با جزئیات کامل هر جلسه
- ✅ **ثبت یکجای چند جلسه** (۳ شاگرد × ۵ تاریخ = ۱۵ جلسه)
- ✅ **تیک وضعیت**: ✅ برگزار / ❌ لغو / 🔄 جبرانی
- ✅ **عملیات یکجا**: علامت‌گذاری همهٔ جلسات روز به‌عنوان برگزار
- ✅ **کپی برنامهٔ هفته**: تکرار همهٔ جلسات هفتهٔ جاری در هفتهٔ بعد
- ✅ **حضور پیشرفته**: تیک به‌موقع/تأخیر/غیبت موجه/غیبت
- ✅ **آمار روزانه**: چند کلاس، چند برگزار، چند لغو
- ✅ **فرمت تلگرام**: خروجی HTML برای ربات

## API Endpoints

### GET — نمایش تقویم
```
GET /api/class-calendar?view=day&date=2026-01-15
GET /api/class-calendar?view=week
GET /api/class-calendar?view=month
GET /api/class-calendar?view=week&format=telegram
```

### POST — عملیات

#### ثبت یکجای چند جلسه
```json
POST /api/class-calendar
{
  "action": "bulk_create",
  "studentIds": ["id1", "id2"],
  "dates": ["2026-01-15T10:00:00Z", "2026-01-17T14:00:00Z"],
  "durationMin": 60,
  "topics": "گرامر - فعل estar"
}
```

#### تیک وضعیت یک جلسه
```json
POST /api/class-calendar
{
  "action": "set_status",
  "sessionId": "abc123",
  "status": "held"  // held | canceled | makeup
}
```

#### عملیات یکجا روی چند جلسه
```json
POST /api/class-calendar
{
  "action": "bulk_action",
  "sessionIds": ["id1", "id2", "id3"],
  "bulkAction": "mark_held"  // mark_held | mark_canceled | mark_makeup | mark_absent | delete
}
```

#### علامت‌گذاری همهٔ جلسات روز
```json
POST /api/class-calendar
{
  "action": "mark_day_held",
  "date": "2026-01-15"
}
```

#### کپی برنامهٔ هفته
```json
POST /api/class-calendar
{
  "action": "copy_week"
}
```

## نمونه خروجی تقویم هفتگی (تلگرام)

```
📅 برنامهٔ هفته — ۱۵ دی تا ۲۱ دی

شنبه (۲ کلاس — ✅ ۲)
  ✅ 10:00 — علی (۶۰د) · گرامر
  ✅ 14:00 — مریم (۴۵د) · مذاکره

یکشنبه (۱ کلاس — ❌ ۱)
  ❌ 09:00 — سعید (۶۰د)

جمع: ۳ کلاس — ✅ ۲ | ❌ ۱
```

## تست
```bash
bun scripts/test-class-calendar.ts
```
