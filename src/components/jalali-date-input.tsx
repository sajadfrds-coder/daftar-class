'use client'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { faDigits, getJalaliParts, jalaliToDate, JALALI_MONTHS } from '@/lib/jalali'

interface Props {
  value: Date
  onChange: (date: Date) => void
  label?: string
  id?: string
}

export function JalaliDateInput({ value, onChange, label = 'تاریخ', id }: Props) {
  const parts = getJalaliParts(value)
  const thisYear = getJalaliParts(new Date()).jy

  const years = Array.from({ length: 5 }, (_, i) => thisYear + 1 - i)
  const days = Array.from({ length: 31 }, (_, i) => i + 1)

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
          onValueChange={(v) => onChange(jalaliToDate(parts.jy, parseInt(v, 10), parts.jd))}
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
          onValueChange={(v) => onChange(jalaliToDate(parseInt(v, 10), parts.jm, parts.jd))}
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
