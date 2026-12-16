# Phase 2: تشخیص تداخل زمانی + گزارش عملکرد استاد

## معرفی

این مرحله دو قابلیت اصلی اضافه می‌کند:
1. **تشخیص تداخل زمانی کلاس‌ها** — هشدار وقت‌های هم‌زمان برای شاگرد/استاد
2. **گزارش عملکرد استاد** — ساعات تدریس، نظرسنجی، تکالیف، مالی، شاگردهای در معرض ریزش

## فایل‌ها

| فایل | نقش |
|---|---|
| `src/lib/schedule-conflicts.ts` | تشخیص تداخل، پیشنهاد زمان جایگزین |
| `src/lib/teacher-report.ts` | گزارش جامع عملکرد استاد |
| `src/app/api/schedule-conflicts/route.ts` | API تشخیص تداخل |
| `src/app/api/teacher-report/route.ts` | API گزارش استاد |

## API Endpoints

### تشخیص تداخل
```
GET /api/schedule-conflicts?studentId=<id>&date=<ISO>&duration=<min>
GET /api/schedule-conflicts?scanDay=<ISO>
GET /api/schedule-conflicts?scanWeek=1
GET /api/schedule-conflicts?suggest=1&studentId=<id>&date=<ISO>&duration=<min>
```

### گزارش استاد
```
GET /api/teacher-report?teacherId=<id>
GET /api/teacher-report?teacherId=<id>&format=telegram
```

## تشخیص تداخل

- **تداخل شاگرد**: یک شاگرد دو کلاس هم‌زمان دارد
- **تداخل استاد**: یک استاد دو کلاس هم‌زمان دارد
- **پیشنهاد زمان جایگزین**: ±۳ روز، ساعات ۹-۲۰

## گزارش استاد شامل

- ساعات تدریس (کل، ماه، هفته)
- تعداد جلسات (کل، ماه، هفته، لغو، جبرانی)
- میانگین نظرسنجی + توزیع امتیازها
- تکالیف (کل، بررسی‌شده، بی‌بازبینی، عقب‌افتاده)
- مالی (درآمد ماه، بدهی کل)
- شاگردهای برتر (XP، حضور، تحویل)
- شاگردهای در معرض ریزش (عقب‌افتاده، غیبت، بی‌کلاس)

## تست
```bash
bun scripts/test-phase-2.ts
```
