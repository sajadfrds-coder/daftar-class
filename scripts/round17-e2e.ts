/**
 * دور ۱۷ از ۲۰ — سوئیت چکی: تحویلِ پیام زمان‌دار + صورت‌حساب Vertex + تست سالم روی دادهٔ زنده
 *
 * زمینهٔ زندهٔ امروز (۲۰۲۶-۱۲-۱۳):
 *   • کلید تازهٔ Gemini (پروژه‌ای که Vertex در آن روشن شد) در DB است؛ خطای مسیر
 *     دوم از «API خاموش» به «صورت‌حساب لازم است» تغییر کرد — سه مرحلهٔ مسیر
 *     باید از هم تفکیک شوند (خاموش/بدون‌صورت‌حساب/آماده).
 *   • round15-e2e روی دادهٔ واقعی شکست: شاگرد واقعی «سجاد رضایی» آرشیو شد و
 *     انتظارِ «تنها یک آرشیو» تست را شکست — تست فرّار ماند (ساختار تست اصلاح شد؛
 *     اینجا رفتارِ سالم روی دادهٔ زنده دوباره تأیید می‌شود).
 *   • sendScheduledMessages قبلاً حتی با تحویلِ صفر «ارسال‌شده» مُهر می‌زد و
 *     پیام برای همیشه گم می‌شد — اکنون تا ۷ روز در صف تلاش می‌ماند.
 *
 * اجرا: DATABASE_URL=file:/home/z/my-project/db/custom.db bun scripts/round17-e2e.ts
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'file:/home/z/my-project/db/custom.db'

import { db } from '../src/lib/db'
import { randomBytes } from 'crypto'
import { sendScheduledMessages } from '../src/lib/telegram'
import { checkEgress, providerHint, isValidGeminiKeyFormat } from '../src/lib/ai-providers'
import { financeOverview } from '../src/lib/finance'
import { entombStudentCascade } from '../src/lib/tombstones'
import { clearSettingsCache } from '../src/lib/settings'

let pass = 0
let fail = 0
const check = (ok: boolean, label: string, got = '') => {
  if (ok) { pass++; console.log(`  ✓ ${label}`) } else { fail++; console.log(`  ✗ ${label}${got ? ` — got=${got}` : ''}`) }
}

async function main() {
  const teacher = (await db.teacher.findFirst({ where: { role: 'owner' } })) ?? (await db.teacher.findFirst())
  if (!teacher) { console.log('✗ استادی در DB نیست'); process.exit(1) }
  const TID = teacher.id
  const now = Date.now()
  const MIN = 60_000

  console.log('\n=== ۱) پیام زمان‌دار به چتِ مرده: در صف می‌ماند، مُهر نمی‌خورد ===')
  const S = await db.student.create({
    data: {
      name: 'داور۱۷ چت‌مرده', email: `r17${randomBytes(4).toString('hex')}@x.com`, level: 'A1',
      token: randomBytes(10).toString('hex'), parentToken: randomBytes(16).toString('hex'),
      teacherId: TID, telegramChatId: '9900170077',
    },
  })
  const M = await db.scheduledMessage.create({
    data: {
      subject: 'داور۱۷ پیام زمان‌دار', text: 'متن آزمونِ دور ۱۷ — یتیم د۱۷', target: 'student',
      studentId: S.id, at: new Date(now - 1 * MIN),
    },
  })
  try {
    const r1 = await sendScheduledMessages()
    const after1 = await db.scheduledMessage.findUnique({ where: { id: M.id } })
    check(r1 === 0, 'چیزی «ارسال‌شده» علامت نمی‌خورد (sent=۰)', `sent=${r1}`)
    check(after1?.sentAt === null && after1?.sentCount === 0, 'ردیف معلق ماند — مُهر sentAt نخورد', `sentAt=${String(after1?.sentAt)}`)
    await new Promise((r) => setTimeout(r, 800))
    const warnRows = await db.botEvent.count({ where: { detail: { contains: 'داور۱۷ پیام زمان‌دار' } } })
    check(warnRows === 1, 'هشدارِ «به هیچ‌کس نرسید» یک‌بار ثبت شد', `rows=${warnRows}`)

    console.log('\n=== ۲) چرخهٔ دوم: هنوز معلق، بدون لاگ تکراری ===')
    await sendScheduledMessages()
    const after2 = await db.scheduledMessage.findUnique({ where: { id: M.id } })
    const warn2 = await db.botEvent.count({ where: { detail: { contains: 'داور۱۷ پیام زمان‌دار' } } })
    check(after2?.sentAt === null, 'چرخهٔ دوم هم معلق ماند (تلاش ادامه دارد)', `sentAt=${String(after2?.sentAt)}`)
    check(warn2 === 1, 'هشدار تکراری نگرفت (throttle درون‌پروسه‌ای)', `rows=${warn2}`)

    console.log('\n=== ۳) انقضای ۷ روز: مُهر با هشدارِ نهایی، نه بی‌صدا ===')
    await db.$executeRawUnsafe('UPDATE ScheduledMessage SET at = ? WHERE id = ?', now - 8 * 24 * 3600 * 1000, M.id)
    const r3 = await sendScheduledMessages()
    const after3 = await db.scheduledMessage.findUnique({ where: { id: M.id } })
    // logBotEvent آتش-و-فراموش است (void) — نوشتنش ممکن است چند میلی‌ثانیه بعد از
    // برگشتِ تابع تمام شود؛ بدون مکث، شمارش با نوشتن مسابقه می‌داد (شاهد زنده).
    await new Promise((r) => setTimeout(r, 800))
    const finalWarn = await db.botEvent.count({ where: { title: { contains: 'پس از ۷ روز' }, detail: { contains: 'داور۱۷ پیام زمان‌دار' } } })
    check(r3 === 1 && after3?.sentAt !== null, 'بعد از ۷ روز از صف کنار رفت (مُهر خورد)', `sent=${r3} sentAt=${String(after3?.sentAt)}`)
    check(after3?.sentCount === 0, 'sentCount=۰ — «تحویل‌شده» تلقی نشد', `sentCount=${after3?.sentCount}`)
    check(finalWarn === 1, 'هشدار نهایی «از صف کنار رفت» ثبت شد', `rows=${finalWarn}`)

    console.log('\n=== ۴) هدفِ بدون گیرنده: بی‌درنگ تمام، بدون ردیف زامبی ===')
    const M2 = await db.scheduledMessage.create({
      data: {
        subject: 'داور۱۷ بدون‌گیرنده', text: 'سطح بی‌همتا — یتیم د۱۷', target: 'level',
        level: 'سطح-خیالی-دور۱۷', at: new Date(now - 1 * MIN),
      },
    })
    const r4 = await sendScheduledMessages()
    const after4 = await db.scheduledMessage.findUnique({ where: { id: M2.id } })
    check(r4 === 1 && after4?.sentAt !== null, 'بدون گیرنده → همین چرخه تمام شد', `sent=${r4} sentAt=${String(after4?.sentAt)}`)
  } finally {
    // ——— پاک‌سازی با سنگ‌مزار (beacon حذف را به ابر می‌برد) ———
    await db.scheduledMessage.deleteMany({ where: { subject: { startsWith: 'داور۱۷' } } })
    await entombStudentCascade(S.id).catch(() => {})
    await db.student.deleteMany({ where: { id: S.id } }).catch(() => {})
    await db.botEvent.deleteMany({ where: { detail: { contains: 'داور۱۷' } } }).catch(() => {})
    await db.botOutbox.deleteMany({ where: { chatId: '9900170077' } }).catch(() => {})
    console.log('🧹 مصنوع‌های دور ۱۷ پاک شدند')
  }

  console.log('\n=== ۵) صورت‌حساب Vertex — تفکیک سه‌مرحله‌ای مسیر دوم (زنده) ===')
  // دور ۱۷ — کلید تازه از مستقیم ۴۰۳ِ «Requests to this API … blocked» می‌گیرد (متن
  // بریدهٔ ۱۶۰نویسه‌ای) — قبلاً این خطا مسیر دوم را نمی‌گرفت و Gemini همان‌جا می‌مرد؛
  // اکنون خودکار به Vertex می‌رود: امضای خطای نهایی باید Vertex باشد، نه مسدودی مستقیم.
  {
    const { probeProviders } = await import('../src/lib/ai-providers')
    const probed = await probeProviders()
    const gp = probed.find((p) => p.id === 'gemini')
    const gerr = gp?.lastError || ''
    check(!/requests to this api/i.test(gerr), 'مسدودی مستقیم به مسیر دوم (Vertex) هدایت شد — نه مرگ همان‌جا', gerr.slice(0, 90))
    check(gerr === '' || /billing to be enabled|has not been used|location/i.test(gerr),
      'خطای نهایی امضای مسیر دوم را دارد (Vertex: صورت‌حساب/منطقه) یا موفق', gerr.slice(0, 90))
    check(/Vertex|OpenRouter|Billing|صورت‌حساب/.test(gp?.hint || ''), 'راهنمای نهایی قابل‌عمل است', (gp?.hint || '').slice(0, 80))
  }
  const eg = await checkEgress(true)
  const vtx = eg.vertexAI
  check(typeof vtx.needsBilling === 'boolean', 'vertexAI سه مُهر دارد: needsEnable/needsBilling/usable', `needsBilling=${String(vtx.needsBilling)}`)
  check(vtx.usable ? vtx.status === 200 : vtx.status !== 200, 'مهرها هم‌خوان‌اند (usable→۲۰۰ یا needsX→۴۰۳)', `status=${vtx.status}`)
  const h = providerHint('gemini', 'This API method requires billing to be enabled. Please enable billing on project #207835654200', 'AQ.AbTestTestTestTestTestTestTestTest')
  check(/Vertex|صورت‌حساب/.test(h) && /Billing|صورت‌حساب/.test(h), 'راهنمای خطای صورت‌حساب فارسی و قابل‌عمل است (Vertex + Billing)', h.slice(0, 60))
  const h2 = providerHint('gemini', 'User location is not supported for the API use.', 'AQ.AbTestTestTestTestTestTestTestTest')
  check(/Vertex|OpenRouter/.test(h2), 'راهنمای خطای منطقه هنوز سرِجایش است (Vertex/OpenRouter)', h2.slice(0, 60))
  check(isValidGeminiKeyFormat('AQ.Ab8RN6IH229VJBL5gEvRm8hN3h9PsUt-wNShyXtXqOTSQ4_acQ') === true, 'کلید فرمت تازه هنوز معتبر شمرده می‌شود')

  console.log('\n=== ۶) نرخ ریزش روی دادهٔ زنده — تست دیگر فرضِ خالی‌بودن ندارد (تأیید دور ۱۵) ===')
  // همان فرمولِ اصلاح‌شدهٔ round15: پایهٔ موجود شمرده می‌شود؛ رفتار cutoff سنجیده می‌شود
  const churnCutoff = new Date(Date.now() - 90 * 24 * 3600 * 1000)
  const archivedBefore = await db.student.count({ where: { archived: true, teacherId: TID, updatedAt: { gte: churnCutoff } } })
  const activeBefore = await db.student.count({ where: { archived: false, teacherId: TID } })
  const ov = await financeOverview(TID)
  const expected = Math.round((archivedBefore / (activeBefore + archivedBefore)) * 100)
  check(ov.churnRate === expected, `ریزش = آرشیوِ ۹۰روزه نسبت به کل (${archivedBefore}/${activeBefore + archivedBefore} = ${expected}٪)`, `got=${ov.churnRate}`)

  console.log(`\n===== دور ۱۷: ${pass} موفق | ${fail} خطا =====\n`)
  process.exit(fail > 0 ? 1 : 0)
}
void main()
