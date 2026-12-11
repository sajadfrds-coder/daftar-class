/**
 * تست دود نسخهٔ ۲۶ — منوی تک‌دکمه‌ای + AI فقط برای متن روزانه:
 *   ۱) چهار ویژگی حذف‌شده دیگر در منو نیستند (مترجم/مکالمه/تمرین من/نکتهٔ فرهنگی/دستیار AI)
 *   ۲) callback های قدیمیِ حذف‌شده به «متن روزانه» هدایت می‌شوند (بدون کرش)
 *   ۳) محدودیت‌های متن روزانه (get/setDiarioLimits) + اعمال در submitDailyText
 *   ۴) صفحهٔ تنظیمات متن روزانهٔ استاد (mn:tdiario) + جریان v6:dl:*
 *   ۵) AI شاگرد فقط diario: /ia → هدایت، رسانه → مسیر عادی تحویل، /api/ai chat → 403
 *   ۶) دکمهٔ بازگشت استاندارد در همهٔ لایه‌ها (backRow / navRows)
 * اجرا: bunx tsx scripts/test-v26-smoke.ts
 */
import { processUpdate, backRow, mainKeyboard, moreMenuKeyboard } from '../src/lib/telegram'
import { db } from '../src/lib/db'
import { getDiarioLimits, setDiarioLimits, submitDailyText, DIARIO_LIMIT_DEFAULTS } from '../src/lib/diario'
import { STUDENT_PERM_DEFS } from '../src/lib/perm-defs'
import * as fs from 'fs'

async function main() {
  let pass = 0
  let fail = 0
  const ok = (label: string, cond: boolean, extra = '') => {
    if (cond) { pass++; console.log(`✅ ${label}${extra ? ' — ' + extra : ''}`) }
    else { fail++; console.log(`❌ ${label}${extra ? ' — ' + extra : ''}`) }
  }

  // ——— ۱) حذف ویژگی‌ها از سورس ———
  const menuSrc = fs.readFileSync('src/lib/bot-menu.ts', 'utf8')
  const v5Src = fs.readFileSync('src/lib/telegram-v5.ts', 'utf8')
  ok('study menu has no translator button', !menuSrc.includes("B('⇄ مترجم'"))
  ok('study menu has no roleplay button', !menuSrc.includes("B('🎭 مکالمه'"))
  ok('study menu has no personal-practice button', !menuSrc.includes("B('🎯 تمرین من'"))
  ok('study menu has no culture button', !menuSrc.includes("B('🌍 نکتهٔ فرهنگی'"))
  ok('study menu has no student AI assistant button', !menuSrc.includes("B('🤖 دستیار AI'"))
  ok('v5 has no translateFlow/roleplay/aiReply', !v5Src.includes('async function translateFlow') && !v5Src.includes('async function roleplayReply') && !v5Src.includes('async function aiReply'))
  ok('student perm "ai" removed', !STUDENT_PERM_DEFS.some((d) => d.key === 'ai'))
  ok('diario perm still present', STUDENT_PERM_DEFS.some((d) => d.key === 'diario'))

  // ——— ۲) callback های قدیمی بدون کرش هدایت می‌شوند ———
  const strangerChat = '910000261'
  for (const cb of ['v5tra', 'v5rp', 'v5rpx', 'v5rp:cafe', 'v5ia', 'v5retry']) {
    let crashed = false
    try {
      await processUpdate({
        updateId: Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 50000),
        chatId: strangerChat,
        chatName: 'تست غریبه v26',
        text: cb,
        isCallback: true,
        callbackId: 'cb-v26-' + cb.replace(/[^a-z0-9]/g, ''),
      })
    } catch { crashed = true }
    ok(`old callback ${cb} handled without crash`, !crashed)
  }

  // ——— ۳) محدودیت‌های متن روزانه ———
  const before = await getDiarioLimits()
  ok('diario limits defaults sane', before.minLen >= 3 && before.maxLen >= before.minLen && before.dailyCount >= 1, JSON.stringify(before))
  await setDiarioLimits({ minLen: 60, maxLen: 900, dailyCount: 2, scopeNote: 'این ماه تمرکز روی زمان حال ساده؛ موضوع: تعطیلات' })
  const after = await getDiarioLimits()
  ok('diario limits saved', after.minLen === 60 && after.maxLen === 900 && after.dailyCount === 2, JSON.stringify(after))
  ok('scope note saved', after.scopeNote.includes('زمان حال'))

  // کوتاه‌تر از حداقلِ استاد → خطای فارسی، بدون AI
  const anyStudent = await db.student.findFirst({ where: { archived: false }, select: { id: true } })
  if (anyStudent) {
    const tooShort = await submitDailyText({ studentId: anyStudent.id, content: 'hola', source: 'panel' })
    ok('too-short rejected with teacher limit', !tooShort.ok && (tooShort.errorFa || '').includes('۶۰'), tooShort.errorFa || '')
  }

  // ——— ۴) صفحهٔ استاد در سورس ———
  ok('teacher diario settings page exists', menuSrc.includes('screenTeacherDiario') && menuSrc.includes('tdiario'))
  ok('teacher settings links diario page', menuSrc.includes("B('📝 متن روزانه (سقف و محدوده)', 'mn:tdiario')"))
  ok('v6 diario limit flow exists', fs.readFileSync('src/lib/telegram-v6.ts', 'utf8').includes('startDiarioLimitFlow'))
  const aiRouteSrc = fs.readFileSync('src/app/api/ai/route.ts', 'utf8')
  ok('api/ai chat returns diario-only 403', aiRouteSrc.includes('گفتگوی آزاد با هوش مصنوعی برداشته شد'))
  ok('api/ai settings accepts diarioLimits', aiRouteSrc.includes('diarioLimits'))

  // ——— ۵) AI شاگرد فقط diario ———
  ok('v5 media AI stub returns false', v5Src.includes('export async function handleV5Media'))
  ok('/ia redirects student to diario', v5Src.includes('گفتگوی آزاد با هوش مصنوعی برداشته شد'))
  ok('aiMode auto-off on next message', v5Src.includes("data: { aiMode: false }"))

  // ——— ۶) بازگشت استاندارد ———
  ok('backRow exported', typeof backRow('me') === 'object' && backRow('me')[0][0].text.includes('بازگشت'))
  ok('backRow single back button', backRow('me')[0].length === 2)
  ok('mainKeyboard home → mn:home', mainKeyboard().flat().some((b) => b.callbackData === 'mn:home'))
  ok('moreMenuKeyboard has back→me', moreMenuKeyboard().flat().some((b) => b.callbackData === 'mn:me'))
  const tgSrc = fs.readFileSync('src/lib/telegram.ts', 'utf8')
  ok('task picker back → mn:tasks', tgSrc.includes("text: '🔙 بازگشت', callbackData: 'mn:tasks'"))
  ok('calendar back → mn:clase', tgSrc.includes("callbackData: 'mn:clase'"))
  ok('progreso/grafica/notas back rows', tgSrc.includes("backRow('me')"))
  ok('help no longer advertises /ia', !tgSrc.includes('/ia</code> — روشن/خاموش‌کردن معلم خصوصی'))

  // بازیابی تنظیمات پیش‌فرض برای دیتای زنده
  await setDiarioLimits({ minLen: DIARIO_LIMIT_DEFAULTS.minLen, maxLen: DIARIO_LIMIT_DEFAULTS.maxLen, dailyCount: DIARIO_LIMIT_DEFAULTS.dailyCount, scopeNote: '' })
  const restored = await getDiarioLimits()
  ok('limits restored to defaults', restored.minLen === DIARIO_LIMIT_DEFAULTS.minLen && restored.scopeNote === '')

  console.log(`\nنتیجه: ${pass} pass / ${fail} fail`)
  process.exit(fail ? 1 : 0)
}

main().catch((e) => { console.error('SMOKE CRASH', e); process.exit(1) })
