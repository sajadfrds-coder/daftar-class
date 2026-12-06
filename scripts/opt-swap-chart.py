#!/usr/bin/env python3
"""جایگزینی QualityTrendChart در students-view با نسخهٔ SVG سبک (بدون recharts)"""
import re
import sys

PATH = "/home/z/my-project/src/components/teacher/students-view.tsx"
src = open(PATH, encoding="utf-8").read()

NEW_FUNC = '''/**
 * نمودار خطی روند نمرهٔ کیفیت تکالیف (۱ تا ۵) — پیاده‌سازی SVG سبک.
 * قبلاً فقط برای همین یک نمودارِ کوچک، کل recharts (۳۸۸KB) در تب «شاگردها»
 * بارگذاری می‌شد؛ حالا این تب خیلی سبک‌تر و سریع‌تر باز می‌شود.
 */
function QualityTrendChart({ tasks }: { tasks: TaskDTO[] }) {
  const series = tasks
    .filter((t) => t.submission && t.submission.quality !== null)
    .map((t) => ({
      label: formatJalali(t.submission!.submittedAt),
      value: t.submission!.quality as number,
      ts: new Date(t.submission!.submittedAt).getTime(),
    }))
    .sort((a, b) => a.ts - b.ts)

  if (series.length < 2) {
    return <p className="text-xs text-muted-foreground py-3 text-center">دادهٔ کافی نیست</p>
  }

  const W = 320
  const H = 120
  const PAD = { top: 10, right: 12, bottom: 14, left: 16 }
  const innerW = W - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (innerW * i) / (series.length - 1)
  const y = (v: number) => PAD.top + innerH * (1 - v / 5)
  const baseline = PAD.top + innerH
  const pts = series.map((p, i) => [x(i), y(p.value)] as const)
  const linePath = pts.map(([px, py], i) => `${i === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`).join(' ')
  const areaPath = `${linePath} L ${x(series.length - 1).toFixed(1)} ${baseline.toFixed(1)} L ${x(0).toFixed(1)} ${baseline.toFixed(1)} Z`

  return (
    <div className="h-[120px] pt-1" dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-full" role="img" aria-label="نمودار روند نمرهٔ کیفیت تکلیف‌ها" preserveAspectRatio="none">
        {/* خطوط راهنمای افقی ۱ تا ۵ */}
        {[1, 2, 3, 4, 5].map((v) => (
          <line key={v} x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="rgba(128,100,80,0.15)" strokeDasharray="3 3" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
        <path d={areaPath} fill="rgba(124,58,237,0.08)" />
        <path d={linePath} fill="none" stroke="#7c3aed" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {series.map((p, i) => (
          <g key={p.ts}>
            <circle cx={x(i)} cy={y(p.value)} r="6" fill="transparent">
              {/* tooltip بومی مرورگر — بدون کتابخانه */}
              <title>{`${p.label} — نمرهٔ کیفیت: ${faDigits(p.value)} از ۵`}</title>
            </circle>
            <circle cx={x(i)} cy={y(p.value)} r="2.5" fill="#7c3aed" pointerEvents="none" />
          </g>
        ))}
      </svg>
    </div>
  )
}'''

# تابع قدیمی: از «function QualityTrendChart» تا انتهای آن (قبل از کامنت گزارش ماهانه)
pattern = re.compile(r"function QualityTrendChart\(\{ tasks \}: \{ tasks: TaskDTO\[\] \}\) \{.*?\n\}\n", re.DOTALL)
m = pattern.search(src)
if not m:
    print("FUNC NOT FOUND")
    sys.exit(1)

src = src[: m.start()] + NEW_FUNC + "\n" + src[m.end():]
open(PATH, "w", encoding="utf-8").write(src)
print("OK — replaced. recharts refs left:", src.count("recharts"), "| ResponsiveContainer:", src.count("ResponsiveContainer"))
