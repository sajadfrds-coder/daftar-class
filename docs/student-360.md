# Student 360 — پروندهٔ جامع زبان‌آموز + حضور پیشرفته

## معرفی

این ماژول دو قابلیت اصلی اضافه می‌کند:
1. **Student 360 Dashboard** — تجمیع همهٔ داده‌های شاگرد در یک پاسخ
2. **حضور و غیاب پیشرفته** — ثبت تأخیر، غیبت موجه و نرخ حضور

## تغییرات دیتابیس

### فیلدهای جدید روی Session:
- `arrivalStatus String?` — وضعیت حضور: `on_time | late | excused | absent | null`
- `lateMinutes Int?` — دقیقه‌های تأخیر
- `absenceReason String?` — دلیل غیبت موجه

## API Endpoints

| مسیر | متد | توضیح |
|---|---|---|
| `/api/student-360?studentId=<id>` | GET | پروندهٔ جامع شاگرد |
| `/api/attendance?studentId=<id>` | GET | آمار حضور شاگرد |
| `/api/attendance` | POST | ثبت وضعیت حضور `{ sessionId, status, lateMinutes?, reason? }` |

## Student 360 شامل

- **پروفایل**: نام، سطح، وضعیت، هدف، سبک یادگیری
- **حضور و غیاب**: نرخ حضور، تأخیر، غیبت موجه، جلسات اخیر
- **تکالیف**: کل، باز، تحویل‌شده، بررسی‌شده، عقب‌افتاده، نرخ تحویل
- **نمرات**: فهرست نمرات، میانگین، روند
- **مالی**: بدهی، پرداختی، صورت‌حساب
- **متن روزانه**: تعداد، میانگین نمره AI
- **پیشرفت**: XP، زنجیره، نشان‌ها، سطح تخمینی، تمرین ماه
- **جلسات پیش‌رو**: ۵ جلسه بعدی
- **تحویل‌های اخیر**: ۵ تحویل آخر

## استفاده

```bash
# آمار حضور یک شاگرد
curl /api/attendance?studentId=abc123

# پروندهٔ جامع
curl /api/student-360?studentId=abc123

# ثبت تأخیر
curl -X POST /api/attendance \
  -H 'Content-Type: application/json' \
  -d '{"sessionId":"xyz","status":"late","lateMinutes":15}'
```

## تست
```bash
bun scripts/test-student-360.ts
```

## فعال‌سازی
۱. `prisma db push` — ایجاد فیلدهای جدید
۲. Merge PR
۳. Deploy
