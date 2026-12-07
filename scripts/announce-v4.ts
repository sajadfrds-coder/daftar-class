/** اعلام نسخهٔ ۴ ربات به گفتگوی استاد — یک پیام راهنمای دستورهای جدید */
import { sendTelegramHtml } from '../src/lib/telegram'
import { getTelegram } from '../src/lib/telegram'

async function main() {
  const t = await getTelegram()
  if (!t?.teacherChatId) {
    console.log('SKIP: گفتگوی استاد وصل نیست')
    return
  }
  const r = await sendTelegramHtml(
    t.teacherChatId,
    [
      '🚀 <b>ربات کلاس، نسخهٔ ۴ آماده است!</b>',
      '',
      'جدیدها برای شاگردها:',
      '• <code>/entregar</code> — تحویل تکلیف از همین‌جا (عکس/ویس/فایل/متن)',
      '• تیک‌زدن چک‌لیست و تایمر تمرین از داخل ربات',
      '• <code>/cal</code> تقویم ماه · <code>/progreso</code> پیشرفت/XP/زنجیره',
      '• <code>/grafica</code> نمودار تمرین · <code>/asistencia</code> حضور',
      '• <code>/biblioteca</code> کتابخانه · <code>/nota</code> نکته‌ها · <code>/silencio</code> سکوت',
      '',
      'جدیدها برای تو (از پنل، تنظیمات ← ابزارهای ربات):',
      '• پیام گروهی و زمان‌دار، نظرسنجی عمومی',
      '• تمدید مهلت با یک دکمه، پاسخ سریع به پیام شاگرد',
      '• سلامت ربات، لاگ کامل، غریبه‌ها، رمز /export',
      '',
      'کارت تایید کلاس هم حالا «غیبت با دلیل» و «نظرسنجی پایان کلاس» دارد. 🌻',
    ].join('\n')
  )
  console.log(r.ok ? 'SENT: اعلام نسخهٔ ۴ به استاد رفت' : 'FAILED: ' + (r.errorFa || r.error))
}

main().catch((e) => {
  console.error('ERROR:', e?.message || e)
  process.exit(1)
})
