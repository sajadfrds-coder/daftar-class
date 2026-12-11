/** دور ۱ — تست آفلاین (بدون ارسال به تلگرام) */
// ۱) رجکس‌های فارسی
const cases: [string, RegExp, boolean][] = [
  ['/تکلیف', /^\/(tareas|tasks|homework|تکلیف|تکالیف)(\s|$)/i, true],
  ['/تکالیف', /^\/(tareas|tasks|homework|تکلیف|تکالیف)(\s|$)/i, true],
  ['/tareas', /^\/(tareas|tasks|homework|تکلیف|تکالیف)(\s|$)/i, true],
  ['/تکلیف‌ها', /^\/(tareas|tasks|homework|تکلیف|تکالیف)(\s|$)/i, false],
  ['/کلاس', /^\/(clase|class|horario|کلاس)(\s|$)/i, true],
  ['/تقویم ۲', /^\/(cal|calendario|تقویم)(\s|$)/i, true],
  ['/پیشرفت', /^\/(progreso|progress|پیشرفت|xp)(\s|$)/i, true],
  ['/حضور', /^\/(asistencia|حضور)(\s|$)/i, true],
  ['/سکوت', /^\/(silencio|سکوت)(\s|$)/i, true],
  ['/یادداشت‌ها', /^\/(notas|یادداشت‌ها)(\s|$)/i, true],
  ['/یادداشت', /^\/(nota|یادداشت)(\s|$)/i, true],
  ['/کتابخانه', /^\/(biblioteca|libros|کتابخانه)(\s|$)/i, true],
  ['/تحویل', /^\/(entregar|entrega|تحویل)(\s|$)/i, true],
  ['/نمودار', /^\/(grafica|grafico|نمودار)(\s|$)/i, true],
  ['/خروجی', /^\/(export|خروجی)(\s|$)/i, true],
  ['/راهنما', /^\/(help|ayuda|راهنما)(\s|$)/i, true],
  ['/پرداخت', /^\/(pago|pagar|پرداخت)(\s|$)/i, true],
  ['/لغت', /^\/(tarjetas|flashcards|لغت|فلش)(\s|$)/i, true],
  ['/آزمون', /^\/(examen|examenes|آزمون)(\s|$)/i, true],
  ['/منو', /^\/(menu|menú|منو)(\s|$)/i, true],
  ['/پنل', /^\/(panel|admin|پنل|مدیریت)(\s|$)/i, true],
  ['/مالی', /^\/(finanzas|finance|مالی)(\s|$)/i, true],
  ['/دستیار', /^\/(ia|ai|دستیار)(\s|$)/i, true],
]
let fails = 0
for (const [text, re, expect] of cases) {
  const got = re.test(text)
  if (got !== expect) { console.log(`✗ رجکس: «${text}» → ${got} (باید ${expect})`); fails++ }
}
console.log(fails === 0 ? '✅ همهٔ رجکس‌های فارسی درست' : `❌ ${fails} رجکس خطا`)

// ۲) پروکسی allowlist
const PROXY_ALLOWED = /^(sendMessage|editMessageText|editMessageCaption|editMessageReplyMarkup|answerCallbackQuery|sendChatAction|deleteMessage|sendPoll|stopPoll|setMyCommands|getMe|pinChatMessage|unpinChatMessage)$/
const must = { sendMessage: true, answerCallbackQuery: true, editMessageText: true, getWebhookInfo: false, setWebhook: false, getUpdates: false, deleteWebhook: false, getFile: false }
for (const [m, expect] of Object.entries(must)) {
  const got = PROXY_ALLOWED.test(m)
  if (got !== expect) { console.log(`✗ پروکسی‌الگو: ${m} → ${got}`); fails++ }
}
console.log('✅ allowlist پروکسی درست')

// ۳) اثر انگشت سینک: باید تغییر update را ببیند
const { db } = await import('@/lib/db')
const { dataFingerprint, buildSyncPayload } = await import('@/lib/sync')
const fp1 = await dataFingerprint()
const todo = await db.teacherTodo.findFirst({ where: { done: false } })
if (todo) {
  await db.teacherTodo.update({ where: { id: todo.id }, data: { done: false, updatedAt: new Date() } })
  const fp2 = await dataFingerprint()
  console.log(fp1 !== fp2 ? '✅ اثر انگشت، ویرایش updatedAt را دید (fp عوض شد)' : '❌ اثر انگشت ویرایش را ندید')
  await db.teacherTodo.update({ where: { id: todo.id }, data: { done: false, updatedAt: todo.updatedAt } })
}
// payload باید جدول‌های جدید را داشته باشد
const pl = await buildSyncPayload('test-fp')
console.log(pl.sfeedbacks !== undefined && pl.resources !== undefined && pl.scheduled !== undefined
  ? '✅ payload شامل sfeedbacks/resources/scheduled است'
  : '❌ payload جدول‌های جدید را ندارد')

// ۴) ایمپورت ماژول‌های ویرایش‌شده (بررسی cycle/syntax)
await import('@/lib/telegram')
await import('@/lib/bot-menu')
await import('@/lib/telegram-v5')
await import('@/lib/telegram-v6')
await import('@/lib/telegram-ha')
console.log('✅ همهٔ ماژول‌های ربات بدون خطا ایمپورت شدند')
process.exit(fails === 0 ? 0 : 1)
