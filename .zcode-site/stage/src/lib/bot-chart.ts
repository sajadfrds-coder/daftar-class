import sharp from 'sharp'

/**
 * ربات نسخهٔ ۴ — نمودار هفتگی تمرین (۳۵):
 * نمودار SVG با متن فارسی (فونت Vazirmatn) → PNG با sharp.
 * خروجی PNG برای sendMessage به‌صورت photo فرستاده می‌شود.
 */

export interface DayStat {
  /** برچسب روز (شمسی کوتاه، مثل «شن ۱۲») */
  label: string
  /** دقیقه‌های تمرین همان روز */
  minutes: number
  /** تعداد تحویل همان روز */
  submissions: number
}

/** ساخت PNG نمودار میله‌ای تمرین روزانه — RTL و فارسی */
export async function renderPracticeChart(
  stats: DayStat[],
  title: string,
  subtitle: string
): Promise<Buffer | null> {
  try {
    const W = 760
    const H = 360
    const padL = 70
    const padR = 24
    const padT = 78
    const padB = 64
    const plotW = W - padL - padR
    const plotH = H - padT - padB
    const n = Math.max(1, stats.length)
    const barW = Math.max(14, Math.min(46, (plotW / n) * 0.62))
    const gap = plotW / n
    const maxMin = Math.max(30, ...stats.map((s) => s.minutes))

    // خطوط راهنما و اعداد محور عمودی (فارسی)
    const digits = (x: number) => String(x).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)])
    const gridLines: string[] = []
    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4
      const val = Math.round((maxMin * (4 - i)) / 4)
      gridLines.push(
        `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>`,
        `<text x="${padL - 12}" y="${y + 6}" font-family="Vazirmatn" font-size="15" fill="#64748b" text-anchor="end">${digits(val)}</text>`
      )
    }

    // میله‌ها — از راست به چپ (روز اول سمت راست)
    const bars: string[] = []
    stats.forEach((s, i) => {
      const x = W - padR - gap * (i + 0.5) - barW / 2
      const h = Math.max(s.minutes > 0 ? 6 : 3, (s.minutes / maxMin) * plotH)
      const y = padT + plotH - h
      const fill = s.minutes > 0 ? '#7c5cff' : '#e2e8f0'
      bars.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="6" fill="${fill}"/>`)
      // عدد دقیقه بالای میله‌های غیرصفر
      if (s.minutes > 0) {
        bars.push(
          `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 8).toFixed(1)}" font-family="Vazirmatn" font-size="14" fill="#4c3d99" text-anchor="middle">${digits(s.minutes)}</text>`
        )
      }
      // برچسب روز زیر میله
      bars.push(
        `<text x="${(x + barW / 2).toFixed(1)}" y="${padT + plotH + 24}" font-family="Vazirmatn" font-size="13" fill="#64748b" text-anchor="middle">${s.label}</text>`
      )
      // نقطهٔ تحویل (روزم با تحویل نشانگر کوچک پایین)
      if (s.submissions > 0) {
        bars.push(
          `<circle cx="${(x + barW / 2).toFixed(1)}" cy="${padT + plotH + 40}" r="4.5" fill="#22b07d"/>`
        )
      }
    })

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#ffffff" rx="18"/>
  <text x="${W - padR}" y="40" font-family="Vazirmatn" font-weight="bold" font-size="24" fill="#1e1b4b" text-anchor="end">${escapeXml(title)}</text>
  <text x="${W - padR}" y="66" font-family="Vazirmatn" font-size="16" fill="#64748b" text-anchor="end">${escapeXml(subtitle)}</text>
  ${gridLines.join('\n')}
  ${bars.join('\n')}
  <circle cx="${padL + 16}" cy="${padT + plotH + 40}" r="4.5" fill="#22b07d"/>
  <text x="${padL + 30}" y="${padT + plotH + 45}" font-family="Vazirmatn" font-size="13" fill="#64748b" text-anchor="start">روزِ تحویل</text>
  <text x="${W - padR}" y="${padT + plotH + 45}" font-family="Vazirmatn" font-size="13" fill="#64748b" text-anchor="end">دقیقهٔ تمرین</text>
</svg>`

    return await sharp(Buffer.from(svg)).png().toBuffer()
  } catch (e) {
    console.error('[bot-chart] render failed', e)
    return null
  }
}

function escapeXml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
