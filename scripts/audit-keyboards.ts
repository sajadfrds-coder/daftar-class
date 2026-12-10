/**
 * ممیزی: پیام‌های sendTelegramHtml بدون keyboard در فایل‌های ربات
 * خطوطی که opts آنها {} است یا اصلاً opts ندارند.
 */
import fs from 'fs'

const files = [
  'src/lib/telegram.ts',
  'src/lib/telegram-v5.ts',
  'src/lib/telegram-v6.ts',
]

for (const f of files) {
  const src = fs.readFileSync(f, 'utf8')
  const lines = src.split('\n')
  console.log(`\n===== ${f} =====`)
  for (let i = 0; i < lines.length; i++) {
    if (/sendTelegramHtml\(/.test(lines[i])) {
      // look ahead up to 12 lines for the closing of the call
      const window = lines.slice(i, i + 14).join('\n')
      // if no 'keyboard' appears before the call closes (rough check: balanced parens), report
      const closeIdx = (() => {
        let depth = 0
        let started = false
        for (let j = i; j < Math.min(lines.length, i + 16); j++) {
          for (const ch of lines[j]) {
            if (ch === '(') { depth++; started = true }
            if (ch === ')') { depth-- }
          }
          if (started && depth === 0) return j
        }
        return -1
      })()
      if (closeIdx > 0) {
        const callText = lines.slice(i, closeIdx + 1).join('\n')
        if (!/keyboard/.test(callText)) {
          console.log(`L${i + 1}: ${lines[i].trim().slice(0, 90)}`)
        }
      }
    }
  }
}
