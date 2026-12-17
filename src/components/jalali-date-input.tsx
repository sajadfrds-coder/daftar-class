'use client'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { faDigits, getJalaliParts, jalaliToDate, JALALI_MONTHS } from '@/lib/jalali'
import { jalaaliMonthLength } from 'jalaali-js'

interface Props {
  value: Date
  onChange: (date: Date) => void
  label?: string
  id?: string
}

export function JalaliDateInput({ value, onChange, label = 'تاریخ', id }: Props) {
  const parts = getJalaliParts(value)
  const thisYear = getJalaliParts(new Date()).jy

  // دور ۳۲ (مرحلهٔ ۲۴ ممیزی) — قبلاً فقط ۵ سال (امروز+۱ تا −۳): ثبت جلسهٔ
  // عقب‌ماندهٔ سال قبل یا برنامه‌ریزی بلندمدت بی‌صدا ناممکن می‌شد. ±۸ سال
  // برای هر دو جهت کافی است (مثل تقویم‌های رایج).
  const years = Array.from({ length: 17 }, (_, i) => thisYear + 8 - i)
  // تعداد روزهای واقعی ماه انتخابی (۱–۶: ۳۱ روز، ۷–۱۱: ۳۰ روز، اسفند: ۲۹/۳۰)
  // بدون این، انتخاب «۳۱» در ماه‌های ۳۰روزه بی‌صدا به اول ماه بعد می‌افتاد
  const days = Array.from({ length: jalaaliMonthLength(parts.jy, parts.jm) }, (_, i) => i + 1)

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="grid grid-cols-3 gap-2" dir="rtl">
        <Select
          value={String(parts.jd)}
          onValueChange={(v) => onChange(jalaliToDate(parts.jy, parts.jm, parseInt(v, 10)))}
        >
          <SelectTrigger id={id} className="w-full">
            <SelectValue placeholder="روز" />
          </SelectTrigger>
          <SelectContent className="max-h-64">
            {days.map((d) => (
              <SelectItem key={d} value={String(d)}>
                {faDigits(d)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={String(parts.jm)}
          onValueChange={(v) => {
            const jm = parseInt(v, 10)
            // روز انتخابی ممکن است در ماه جدید نباشد (مثلاً ۳۱ در مهرِ ۳۰روزه) → به آخرین روز ماه clamp می‌شود
            const jd = Math.min(parts.jd, jalaaliMonthLength(parts.jy, jm))
            onChange(jalaliToDate(parts.jy, jm, jd))
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="ماه" />
          </SelectTrigger>
          <SelectContent>
            {JALALI_MONTHS.map((m, i) => (
              <SelectItem key={m} value={String(i + 1)}>
                {m}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={String(parts.jy)}
          onValueChange={(v) => {
            const jy = parseInt(v, 10)
            // سال کبیسه → اسفند ۳۰ روزه است؛ روز ۳۰/۳۱ به آخرین روز معتبر clamp می‌شود
            const jd = Math.min(parts.jd, jalaaliMonthLength(jy, parts.jm))
            onChange(jalaliToDate(jy, parts.jm, jd))
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="سال" />
          </SelectTrigger>
          <SelectContent>
            {years.map((y) => (
              <SelectItem key={y} value={String(y)}>
                {faDigits(y)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
