From d81bc37271855556d45d60692bb563730bd6bc1d Mon Sep 17 00:00:00 2001
From: sajadfrds-coder <sajadfrds@gmail.com>
Date: Sun, 20 Dec 2026 17:17:11 +0000
Subject: [PATCH] =?UTF-8?q?refactor(phase4):=20=D8=AF=D9=88=D8=B1=20=DB=B6?=
 =?UTF-8?q?=DB=B0=20=E2=80=94=20=D8=A8=D8=B1=D8=B4=D9=90=20=D8=AF=D9=88?=
 =?UTF-8?q?=D9=85=D9=90=20=D8=B4=DA=A9=D8=B3=D8=AA=D9=86=D9=90=20telegram.?=
 =?UTF-8?q?ts:=20=D9=84=D8=A7=DB=8C=D9=87=D9=94=20telegram-chat=20(=DA=AF?=
 =?UTF-8?q?=D9=81=D8=AA=DA=AF=D9=88=D8=8C=20=D8=B1=D8=B3=D8=A7=D9=86=D9=87?=
 =?UTF-8?q?=D8=8C=20=D8=AA=D8=AD=D9=88=DB=8C=D9=84=20+=20=D8=A7=D8=AB?=
 =?UTF-8?q?=D8=B1=D9=87=D8=A7=DB=8C=20=D8=AC=D8=A7=D9=86=D8=A8=DB=8C=20+?=
 =?UTF-8?q?=20=D9=81=D8=B1=D9=85atter=D9=87=D8=A7)=20=E2=80=94=20=DB=B1?=
 =?UTF-8?q?=DB=B3=DB=B2=DB=B1=20=D8=AE=D8=B7=D8=8C=20=D8=B1=D9=81=D8=AA?=
 =?UTF-8?q?=D8=A7=D8=B1=20=DB=B1:=DB=B1=D8=8C=20=DB=B1=DB=B0=20=D9=82?=
 =?UTF-8?q?=D9=81=D9=84=D9=90=20=D8=AA=D8=A7=D8=B2=D9=87?=
MIME-Version: 1.0
Content-Type: text/plain; charset=UTF-8
Content-Transfer-Encoding: 8bit

---
 docs/round-60-phase4-chat-split-2026-12-21.md |   71 +
 src/lib/__tests__/round54-owner.test.ts       |    4 +-
 src/lib/__tests__/round60-phase4-chat.test.ts |  200 +++
 src/lib/telegram-chat.ts                      | 1399 +++++++++++++++++
 src/lib/telegram.ts                           | 1388 +---------------
 5 files changed, 1709 insertions(+), 1353 deletions(-)
 create mode 100644 docs/round-60-phase4-chat-split-2026-12-21.md
 create mode 100644 src/lib/__tests__/round60-phase4-chat.test.ts
 create mode 100644 src/lib/telegram-chat.ts

diff --git a/docs/round-60-phase4-chat-split-2026-12-21.md b/docs/round-60-phase4-chat-split-2026-12-21.md
new file mode 100644
index 0000000..410a5b7
--- /dev/null
+++ b/docs/round-60-phase4-chat-split-2026-12-21.md
@@ -0,0 +1,71 @@
+# دور ۶۰ — فاز ۴ (برشِ دوم): لایهٔ «گفتگو، رسانه و تحویل» از telegram.ts جدا شد (2026-12-21)
+
+- **تاریخ:** ۳۰ آذر ۱۴۰۵ (2026-12-21)
+- **جای در نقشهٔ راه:** فاز ۴ (بالغ‌سازی مهندسی)، دورِ دوم. دور ۵۹ هستهٔ حمل‌ونقل را به
+  `telegram-core.ts` برد؛ این دور خانوادهٔ گفتگوی استاد↔شاگرد را به `telegram-chat.ts`.
+- **قرارداد فاز ۴:** telegram.ts ماژولار با فایل‌های زیر ۱۰۰۰ خط؛ تست رفتاری؛ i18n کامل؛ صفر alert().
+
+## چه چیزی جابه‌جا شد (۹ سگمنت، رفتار ۱:۱)
+
+جابه‌جایی **بایت‌به‌بایت** با اسکریپت استخراج انجام شد — نه بازنویسی؛ یک کلمه از منطق عوض نشد:
+
+1. **گیرندهٔ فعال استاد** (Setting پایدار) — `getTeacherReplyTarget`/`setTeacherReplyTarget`/`clearTeacherReplyTarget`
+2. **گیت‌های عضویت** — `whoIsChat`، `chatAuthorized` (با `isOwnerChat`)، دفترچهٔ غریبه‌ها + هرس + `replyStrangerGate`، `isChatAllowedForStudent`
+3. **تکالیف بازِ شاگرد** — خطوطِ آماده + `/tareas` + دکمهٔ انتخاب تکلیف (جریان رسانه به `taskPickerKeyboard` نیاز دارد)
+4. **فرمatterهای اعلان** — سه سازندهٔ متنِ تحویل/بررسی/یادآوری + `hhmm` (ساعتِ دیواریِ تهران) + `notifyTeacher` (ماتریس اعلانِ استاد)
+5. **وضعیت گفتگوهای نیمه‌کاره** — `TgConversation` + نقشهٔ `conversations` + set/take/peek/drop + `CONV_CANCEL_RE` + هندلرِ `/cancel`
+6. **ضد-اسپمِ ساعتی + رسانهٔ در انتظارِ انتخابِ تکلیف**
+7. **چت v2 کامل** — اینباکس استاد، بازکردن گفتگو، پاسخ سریع، رسانهٔ دولطرفهٔ استاد (آلبوم/فوروارد/ریپلای بومی)، فایل آزادِ شاگرد→استاد، کلِ جریان تحویل (متن/فایل/درایو) و اثرهای جانبیِ مشترکِ هر تحویل (XP/نشان/والد/وابسته/جفتی)
+8. **پاسخ سریع استاد (۵۵) + گفتگوی پیوسته (۱۲)** — چهار هندلرِ پاسخِ متنی + کارت رسید
+
+**اندازه‌ها:** telegram.ts ۵۲۴۹ → **۳۹۲۸ خط**؛ `telegram-chat.ts` = **۱۳۹۹ خط** (۹ سگمنت + هدر).
+مسیرِ فاز ۴ تا اینجا: ۵۲۴۹ ← (۵۹) ← ۳۹۲۸. هسته ۱۷۰۸ + گفتگو ۱۳۹۹.
+
+## قیدهای معماری برقرار
+
+- **یک‌طرفه:** `telegram-chat` هرگز از فاساد/روتر (`telegram.ts`) import نمی‌کند (قفل تست).
+  زنجیره: `telegram.ts → telegram-chat.ts → telegram-core.ts`. leafها (chat-store، sync،
+  storage، student-drive، gamify) عمدتاً dynamic-import همان قبل؛ v5/v6 فقط درونِ
+  هندلرِ لغو dynamic صدا زده می‌شوند — همان الگوی دورهٔ قبل، بی‌چرخهٔ ایستا.
+- **تک‌نمونهٔ سینگلتون‌ها:** نقشه‌های `conversations`/`spamTimestamps`/`pendingMedia`/
+  دفترچه‌های غریبه فقط در این ماژول زندگی می‌کنند — قفلِ ضدِ «مغزِ دوپاره» می‌گوید
+  نسخهٔ دومی در telegram.ts ظهور نکند.
+- **فاساد دست‌نخورده:** `export * from './telegram-chat'` — هر ۴۱ فراخوان (satelliteها +
+  ۷۴ مسیر API) و importهای عمومی (`setConversation`، `dropConversation`، `CONV_CANCEL_RE`،
+  `notifyTeacher`، سه فرمATTER، `runSubmissionSideEffects`، `checkAndNotifyBadges`، trioی
+  گیرندهٔ فعال) بدون یک خط تغییر کار می‌کنند.
+
+## به‌روزرسانی اشاره‌گر قفل قدیمی
+
+قفلِ دور ۵۴ («گیت‌های نقش مالک») `chatAuthorized` را در `telegram.ts` اسکن می‌کرد و قرمز شد —
+دقیقاً همان چیزی که قفل برایش ساخته شده: جابه‌جایی کد بدون به‌روزرسانی قفل. اشاره‌گر به
+`telegram-chat.ts` منتقل شد — همان الگویی که دور ۵۹ برای `getTelegram` به هسته انجام داد؛
+همان تضمین، آدرسِ تازه.
+
+## قفل‌های رگرسیون — `src/lib/__tests__/round60-phase4-chat.test.ts` (۱۰ تست)
+
+1. **یک‌طرفه‌بودن لایه‌ها** — اسکن هر importِ ایستا: نه `'./telegram'`، نه `'@/lib/telegram'`، نه v5/v6 ایستا.
+2. **سینگلتون‌ها فقط این‌جا** — پنج نقشه در telegram-chat هست، در telegram.ts نیست.
+3. **فاساد** — `export *` + بلوکِ importِ روتر حاوی همهٔ ۲۷ نمادِ مصرفی.
+4. **صادرات عمومی** — ۱۳ نمادِ عمومیِ جابه‌جاشده با `export` صادر شده‌اند.
+5. **بدون کپیِ مرده** — ۱۴ اعلانِ تابع در telegram.ts نیست و در telegram-chat هست.
+6. **سطح import محدود** — importهای ایستا فقط از ۹ منبعِ مجاز (هسته + leafها).
+7. **مسیرِ خط‌شمار** — telegram.ts < ۳۹۵۰ خط؛ فقط کوچک‌تر می‌شود.
+8. **رفتار `hhmm`** — ثابتِ UTC→تهران (۰۳:۳۰ / ۰۰:۰۰).
+9. **رفتار `CONV_CANCEL_RE`** — تمام‌متن (لغو/cancel می‌گیرد؛ «لغو کن»/«cancelar» رد).
+10. **رفتار سه فرمATTER اعلان** — نمرهٔ فارسی، بازخورد، حذفِ خطِ نمره با null.
+
+## گیت‌های محلی (همان CI شش‌گِیتی)
+
+- `bunx tsc --noEmit` ✅
+- `bun run lint` (eslint . --max-warnings 0) ✅
+- `bun test`: **۱۹۰ تست** (۱۸۰ + ۱۰ قفلِ این دور) — صفر قرمز ✅
+- `bun run build` ✅
+
+## تغییر فایل‌ها
+
+- `src/lib/telegram-chat.ts` (جدید) — لایهٔ گفتگو/رسانه/تحویل (۱۳۹۹ خط)
+- `src/lib/telegram.ts` — حذفِ ۹ سگمنت + import/re-export از لایهٔ تازه (۵۲۴۹ → ۳۹۲۸)
+- `src/lib/__tests__/round60-phase4-chat.test.ts` (جدید) — ۱۰ قفلِ این دور
+- `src/lib/__tests__/round54-owner.test.ts` — به‌روزرسانی اشاره‌گرِ قفل مالک (الگوی دور ۵۹)
+- `docs/round-60-phase4-chat-split-2026-12-21.md` (جدید) — همین سند
diff --git a/src/lib/__tests__/round54-owner.test.ts b/src/lib/__tests__/round54-owner.test.ts
index ef59a20..376c8dd 100644
--- a/src/lib/__tests__/round54-owner.test.ts
+++ b/src/lib/__tests__/round54-owner.test.ts
@@ -38,7 +38,9 @@ test('round54: getTelegram مقدار DB را با مالک کد-قفل بازم
 
 test('round54: گیت‌های نقش مالک را بدون DB می‌شناسند', () => {
   // chatAuthorized — مالک همیشه عضو کلاس
-  const chatAuth = telegramSrc.match(/async function chatAuthorized[\s\S]{0,700}/)?.[0] || ''
+  // (دور ۶۰ / فاز ۴ — لایهٔ گفتگو/گیت‌ها به telegram-chat.ts رفت؛ قفل دنبالش)
+  const chatSrc = readFileSync(join(root, 'src/lib/telegram-chat.ts'), 'utf8')
+  const chatAuth = chatSrc.match(/async function chatAuthorized[\s\S]{0,700}/)?.[0] || ''
   expect(chatAuth).toContain('isOwnerChat(chatId)')
   // roleOf در bot-menu — مالک = استاد
   const roleOf = botMenuSrc.match(/async function roleOf[\s\S]{0,400}/)?.[0] || ''
diff --git a/src/lib/__tests__/round60-phase4-chat.test.ts b/src/lib/__tests__/round60-phase4-chat.test.ts
new file mode 100644
index 0000000..3d7d69d
--- /dev/null
+++ b/src/lib/__tests__/round60-phase4-chat.test.ts
@@ -0,0 +1,200 @@
+/**
+ * دور ۶۰ — قفلِ برشِ دومِ فاز ۴: لایهٔ «گفتگو، رسانه و تحویل» (telegram-chat)
+ *
+ * دور ۵۹ هستهٔ حمل‌ونقل را برد؛ این دور خانوادهٔ گفتگوی استاد↔شاگرد را
+ * (وضعیت گفتگوهای نیمه‌کاره، گیرندهٔ فعال، گیت‌های عضویت/غریبه، اینباکس،
+ * پاسخ سریع، رسانهٔ دولطرفه، جریان تحویل، اثرهای جانبی مشترک، فرمatterها).
+ * قفل‌ها:
+ *  ۱) یک‌طرفه‌بودن لایه‌ها — telegram-chat هرگز از فاساد/روتر import نمی‌کند
+ *  ۲) سینگلتون‌ها (نقشه‌های گفتگو/اسپم/رسانه) فقط یک‌جا زندگی می‌کنند
+ *  ۳) فاساد همهٔ نمادهای عمومی را مثل قبل بیرون می‌دهد (۴۱ فراخوان سالم)
+ *  ۴) هیچ کپیِ مرده‌ای در telegram.ts نمانده
+ *  ۵) مسیرِ مدولارسازی: telegram.ts فقط کوچک‌تر می‌شود
+ *  ۶) رفتارِ نمادهای خالص (hhmm، کلیدواژه‌های لغو، فرمatterهای اعلان) عین دور ۵۹
+ */
+import { readFileSync } from 'fs'
+import { join } from 'path'
+import { test, expect } from 'bun:test'
+import {
+  CONV_CANCEL_RE,
+  buildCheckedTelegramText,
+  buildReminderTelegramText,
+  buildSubmissionTelegramText,
+  hhmm,
+} from '@/lib/telegram'
+
+const root = join(import.meta.dir, '..', '..', '..')
+const telegramSrc = readFileSync(join(root, 'src/lib/telegram.ts'), 'utf8')
+const chatSrc = readFileSync(join(root, 'src/lib/telegram-chat.ts'), 'utf8')
+const coreSrc = readFileSync(join(root, 'src/lib/telegram-core.ts'), 'utf8')
+
+test('round60: telegram-chat هرگز از فاساد/روتر (telegram.ts) import نمی‌کند — لایه‌ها یک‌طرفه', () => {
+  for (const line of chatSrc.split('\n')) {
+    const t = line.trim()
+    // خطِ بستنِ importِ چندخطی هم مسیر را حمل می‌کند («} from './x'»)
+    if (t.startsWith('import ') || /^} from '/.test(t)) {
+      expect(t).not.toContain("'./telegram'")
+      expect(t).not.toContain("'@/lib/telegram'")
+      // v5/v6 فقط درونِ هندلرِ لغو به‌صورت dynamic مجازند — نه import ایستا
+      if (t.startsWith('import ')) {
+        expect(t).not.toContain('./telegram-v5')
+        expect(t).not.toContain('./telegram-v6')
+      }
+    }
+  }
+})
+
+test('round60: سینگلتون‌های گفتگو/رسانه فقط و فقط در telegram-chat زندگی می‌کنند (بدون مغزِ دوپاره)', () => {
+  for (const map of [
+    'const conversations =',
+    'const pendingMedia =',
+    'const spamTimestamps =',
+    'const strangerRepliedAt =',
+    'const strangerLoggedAt =',
+  ]) {
+    expect(chatSrc).toContain(map)
+    expect(telegramSrc).not.toContain(map)
+  }
+})
+
+test('round60: فاساد — telegram.ts لایهٔ گفتگو را re-export می‌کند و روتر هندلرها را از آن می‌گیرد', () => {
+  expect(telegramSrc).toContain("export * from './telegram-chat'")
+  const imp = telegramSrc.match(/import \{[\s\S]*?\} from '\.\/telegram-chat'/)?.[0] || ''
+  expect(imp.length).toBeGreaterThan(0)
+  for (const fn of [
+    'whoIsChat',
+    'chatAuthorized',
+    'replyStrangerGate',
+    'isChatAllowedForStudent',
+    'handleTasksCommand',
+    'handleCancelCommand',
+    'handleChatInbox',
+    'handleChatOpen',
+    'handleQuickReply',
+    'handleIncomingMedia',
+    'processSubmissionMedia',
+    'handleSubmitText',
+    'handleReplyCallback',
+    'handleTeacherReplyText',
+    'handleTeacherFreeText',
+    'sendFreeMediaToTeacher',
+    'takeConversation',
+    'setConversation',
+    'dropConversation',
+    'CONV_CANCEL_RE',
+    'strangerRepliedAt',
+    'STRANGER_REPLY_COOLDOWN_MS',
+    'notifyTeacher',
+    'hhmm',
+    'taskPickerKeyboard',
+    'isSpammingChat',
+    'takePendingMedia',
+  ]) {
+    expect(imp).toContain(fn)
+  }
+})
+
+test('round60: همهٔ نمادهای عمومیِ جابه‌جاشده در telegram-chat صادر شده‌اند (هیچ فراخوانی نشکند)', () => {
+  for (const decl of [
+    'export async function getTeacherReplyTarget',
+    'export async function setTeacherReplyTarget',
+    'export async function clearTeacherReplyTarget',
+    'export async function notifyTeacher',
+    'export function buildSubmissionTelegramText',
+    'export function buildCheckedTelegramText',
+    'export function buildReminderTelegramText',
+    'export function setConversation',
+    'export function dropConversation',
+    'export const CONV_CANCEL_RE',
+    'export async function runSubmissionSideEffects',
+    'export async function checkAndNotifyBadges',
+    'export interface TgConversation',
+  ]) {
+    expect(chatSrc).toContain(decl)
+  }
+})
+
+test('round60: هیچ کپیِ مرده‌ای از کدِ جابه‌جاشده در telegram.ts نمانده', () => {
+  for (const decl of [
+    'async function whoIsChat(',
+    'async function chatAuthorized(',
+    'async function handleChatInbox(',
+    'async function handleChatOpen(',
+    'async function handleIncomingMedia(',
+    'async function processSubmissionMedia(',
+    'async function handleTeacherFreeText(',
+    'async function handleTeacherReplyText(',
+    'export async function runSubmissionSideEffects(',
+    'export async function checkAndNotifyBadges(',
+    'async function notifyTeacher(',
+    'function hhmm(',
+    'function takeConversation(',
+    'export function setConversation(',
+  ]) {
+    expect(telegramSrc).not.toContain(decl)
+    expect(chatSrc).toContain(decl)
+  }
+})
+
+test('round60: سطح importِ telegram-chat فقط هسته و leafهای مجاز است', () => {
+  const allowed = [
+    './telegram-core',
+    '@/lib/db',
+    '@/lib/settings',
+    '@/lib/jalali',
+    './tz',
+    './bot-stats',
+    './notif-prefs',
+    './chat-store',
+    './chat-store-quickreplies',
+  ]
+  for (const line of chatSrc.split('\n')) {
+    const t = line.trim()
+    if (t.startsWith('import ') || /^} from '/.test(t)) {
+      const m = t.match(/from '([^']+)'/)
+      if (!m) continue // آغازِ importِ چندخطی
+      expect(allowed).toContain(m[1])
+    }
+  }
+})
+
+test('round60: مسیرِ مدولارسازی — telegram.ts زیر ۳۹۵۰ خط (از ۵۲۴۹ آمد) و فقط کوچک‌تر می‌شود', () => {
+  const n = (s: string) => s.split('\n').length
+  expect(n(telegramSrc)).toBeLessThan(3950)
+  expect(n(chatSrc)).toBeGreaterThan(1300)
+  expect(n(coreSrc)).toBeGreaterThan(1500)
+})
+
+test('round60: hhmm — ساعتِ دیواریِ تهران با ارقام فارسی (همان قولِ دور ۵۹ برای لایهٔ گفتگو)', () => {
+  // ۰۰:۰۰ UTC = ۰۳:۳۰ تهران (ایران از ۱۴۰۱ بدون ساعت تابستانی — UTC+3:30 ثابت)
+  expect(hhmm(new Date('2026-01-15T00:00:00Z'))).toBe('۰۳:۳۰')
+  // ۲۰:۳۰ UTC = نیمه‌شب تهران
+  expect(hhmm(new Date('2026-01-15T20:30:00Z'))).toBe('۰۰:۰۰')
+})
+
+test('round60: CONV_CANCEL_RE — کلیدواژه‌های خروج، تمام‌متن (نه زیررشته)', () => {
+  for (const w of ['لغو', 'بی‌خیال', 'بیخیال', 'انصراف', 'کنسل', 'cancel', 'CANCEL']) {
+    expect(CONV_CANCEL_RE.test(w)).toBe(true)
+  }
+  for (const w of ['لغو کن', 'cancelar', 'کنسلی نیست', '']) {
+    expect(CONV_CANCEL_RE.test(w)).toBe(false)
+  }
+})
+
+test('round60: فرمatterهای اعلانِ تحویل/بررسی/یادآوری — همان خروجی، حالا از لایهٔ گفتگو', () => {
+  const s = buildSubmissionTelegramText('سارا', 'تمرین اول')
+  expect(s).toContain('تحویل تکلیف')
+  expect(s).toContain('سارا')
+  expect(s).toContain('تمرین اول')
+
+  const c1 = buildCheckedTelegramText('سارا', 'تمرین اول', 4, 'خوب بود')
+  expect(c1).toContain('نمره: ۴/۵')
+  expect(c1).toContain('بازخورد استاد: خوب بود')
+  const c2 = buildCheckedTelegramText('سارا', 'تمرین اول', null, null)
+  expect(c2).not.toContain('نمره')
+
+  const r = buildReminderTelegramText('سارا', 'تمرین اول', new Date('2026-03-21T12:00:00Z'))
+  expect(r).toContain('یادآوری تکلیف')
+  expect(r).toContain('سارا')
+  expect(r).toContain('تمرین اول')
+})
diff --git a/src/lib/telegram-chat.ts b/src/lib/telegram-chat.ts
new file mode 100644
index 0000000..f108686
--- /dev/null
+++ b/src/lib/telegram-chat.ts
@@ -0,0 +1,1399 @@
+/**
+ * دور ۶۰ / فاز ۴ — لایهٔ «گفتگو، رسانه و تحویل» (telegram-chat)
+ *
+ * برشِ دومِ شکستنِ telegram.ts (دور ۵۹ هستهٔ حمل‌ونقل را برد؛ این دور
+ * خانوادهٔ گفتگوی استاد↔شاگرد را): وضعیت گفتگوهای نیمه‌کاره (Conversation)،
+ * گیرندهٔ فعال استاد، گیت‌های عضویت/غریبه، اینباکس گفتگوها، پاسخ سریع،
+ * رسانهٔ دولطرفه + آلبوم، جریان تحویل تکلیف (متن/فایل/درایو)، اثرهای
+ * جانبیِ مشترکِ تحویل (XP/نشان/والد/وابسته/جفتی) و فرمatterهای اعلان.
+ *
+ * قید معماری (قفل تست): این ماژول هرگز از './telegram' (فاساد/روتر) import
+ * نمی‌کند — جریان یک‌طرفه: telegram.ts → telegram-chat.ts → telegram-core.ts.
+ * تکیهٔ leafها مجاز و عمدتاً dynamic است (chat-store، sync، storage،
+ * student-drive، gamify)؛ telegram-v5/v6 فقط درون هندلرِ لغو به‌صورت dynamic
+ * صدا زده می‌شوند (همان الگوی قبلی — بی‌چرخهٔ ایستا).
+ */
+import { db } from '@/lib/db'
+import { getSetting, setSetting, getTeacherName } from '@/lib/settings'
+import { formatJalali, formatJalaliWithWeekday, faDigits } from '@/lib/jalali'
+import { tehranParts } from './tz'
+import {
+  logBotEvent,
+  getBotFeatures,
+} from './bot-stats'
+import { teacherNotifOn, type TeacherNotifKey } from './notif-prefs'
+import {
+  recordChatMessage, markStudentThreadRead, inboxPreview,
+  stampChatMsgTgId, findStudentMsgByTeacherTgId, findTeacherMsgByStudentTgId,
+} from './chat-store'
+import { QUICK_REPLIES, quickReplyRows } from './chat-store-quickreplies'
+import {
+  TelegramUpdate,
+  TgKeyboardButton,
+  answerCallback,
+  backRow,
+  deliverPanel,
+  downloadTelegramFile,
+  escapeTelegramHtml,
+  getTelegram,
+  isOwnerChat,
+  mainKeyboard,
+  maskPhones,
+  menuKeyboardFor,
+  rememberSeenChat,
+  sendChatAction,
+  sendTelegramFile,
+  sendTelegramHtml,
+  sendTelegramHtmlWithReply,
+  teacherMenuButtons,
+  tg,
+} from './telegram-core'
+
+/** جلوگیری از اسپمِ پاسخ خودکار: هر گفتگو در ۲۴ ساعت یک بار راهنما می‌گیرد */
+export const strangerRepliedAt = new Map<string, number>()
+export const STRANGER_REPLY_COOLDOWN_MS = 24 * 3600 * 1000
+/** گیرندهٔ پیوستهٔ پیام‌های آزاد استاد — آخرین شاگردِ در حال گفتگو (Setting پایدار) */
+export async function getTeacherReplyTarget(): Promise<{ studentId: string; name: string; chatId: string } | null> {
+  const id = (await getSetting<string>('teacherReplyTarget')) || null
+  if (!id) return null
+  const s = await db.student.findFirst({
+    where: { id, archived: false },
+    select: { id: true, name: true, telegramChatId: true },
+  })
+  if (!s?.telegramChatId) return null
+  return { studentId: s.id, name: s.name, chatId: s.telegramChatId }
+}
+
+export async function setTeacherReplyTarget(studentId: string): Promise<void> {
+  await setSetting('teacherReplyTarget', studentId)
+}
+
+export async function clearTeacherReplyTarget(): Promise<void> {
+  await setSetting('teacherReplyTarget', null)
+}
+/** چه کسی پشت این chatId است؟ (شاگردِ وصل‌شده یا والدِ فرزندان) */
+export async function whoIsChat(chatId: string): Promise<
+  | { role: 'student'; id: string; name: string }
+  | { role: 'parent'; kids: { name: string; id: string }[] }
+  | null
+> {
+  const student = await db.student.findFirst({
+    where: { telegramChatId: chatId, archived: false },
+    select: { id: true, name: true },
+  })
+  if (student) return { role: 'student', id: student.id, name: student.name }
+  const kids = await db.student.findMany({
+    where: { parentChatId: chatId, archived: false },
+    select: { id: true, name: true },
+  })
+  if (kids.length > 0) return { role: 'parent', kids }
+  return null
+}
+
+/** این گفتگو عضو کلاس است؟ (شاگردِ ثبت‌شده، والد، خودِ استاد یا چنل کلاس) */
+export async function chatAuthorized(chatId: string): Promise<boolean> {
+  // دور ۵۴ — مالکِ کد-قفل همیشه عضو کلاس است؛ حتی وقتی ردیف تنظیمات تلگرام
+  // هنوز ساخته نشده باشد (گیت غریبه نباید استاد را بپندارد).
+  if (isOwnerChat(chatId)) return true
+  const t = await getTelegram()
+  if (t?.teacherChatId && chatId === t.teacherChatId) return true
+  if (t?.channelChatId && chatId === t.channelChatId) return true
+  return Boolean(await whoIsChat(chatId))
+}
+
+/** دفترچهٔ غریبه‌ها: هر گفتگو حداکثر یک رویداد در ۲۴ ساعت (۸۵) */
+const strangerLoggedAt = new Map<string, number>()
+
+/** هرس دفترچه‌های کوچک غریبه‌ها (نسخهٔ ۲۷): این نقشه‌ها برای همیشه رشد می‌کردند
+ *  — حالا وقتی بزرگ شدند، مدخل‌های قدیمی‌تر از ۲۴ ساعت دور ریخته می‌شوند. */
+function sweepStrangerMaps(): void {
+  const cutoff = Date.now() - 24 * 3600_000
+  for (const [k, v] of strangerLoggedAt) if (v < cutoff) strangerLoggedAt.delete(k)
+  for (const [k, v] of strangerRepliedAt) if (v < cutoff) strangerRepliedAt.delete(k)
+}
+
+/** پیامِ «درِ بسته» برای غریبه‌ها — ربات فقط برای شاگردهای ثبت‌شدهٔ کلاس فعال است. */
+export async function replyStrangerGate(u: TelegramUpdate): Promise<void> {
+  if (strangerLoggedAt.size > 200 || strangerRepliedAt.size > 200) sweepStrangerMaps()
+  // ثبت پایدار در پنل استاد (۸۵): آیدی + نام + متن کوتاه
+  const lastLog = strangerLoggedAt.get(u.chatId) || 0
+  if (Date.now() - lastLog > 24 * 3600_000) {
+    strangerLoggedAt.set(u.chatId, Date.now())
+    void logBotEvent({
+      kind: 'stranger',
+      title: `پیام غریبه: ${maskPhones(u.chatName || '')}`,
+      chatId: u.chatId,
+      // مرحلهٔ ۱۵ ممیزی — محتوای خصوصیِ غریبه ذخیره نمی‌شود؛ فقط نوع/طول
+      detail: (u.text || u.media) ? `[${u.media?.kind || 'متن'} — ${u.text.length} نویسه]` : null,
+    })
+  }
+  const last = strangerRepliedAt.get(u.chatId) || 0
+  if (Date.now() - last <= STRANGER_REPLY_COOLDOWN_MS) return
+  strangerRepliedAt.set(u.chatId, Date.now())
+  const teacherName = await getTeacherName()
+  try {
+    await sendTelegramHtml(
+      u.chatId,
+      [
+        `🔒 این ربات فقط برای شاگردهای کلاسِ اسپانیاییِ ${escapeTelegramHtml(teacherName)} فعال است.`,
+        '',
+        'اگر شاگرد این کلاسی، آیدی عددی‌ات را برای استاد بفرست تا فعال شوی:',
+        `<code>${escapeTelegramHtml(u.chatId)}</code>`,
+        '👆 روی عدد بزن تا کپی شود.',
+      ].join('\n')
+    )
+  } catch { /* بی‌صدا */ }
+}
+
+/** آیا این گفتگو خودِ شاگرد یا والدِ اوست؟ — امنیتِ کارت‌های تعاملی (تایید وقت/زمان تکلیف) */
+export async function isChatAllowedForStudent(
+  chatId: string,
+  student: { id: string; telegramChatId: string | null }
+): Promise<boolean> {
+  if (student.telegramChatId && chatId === student.telegramChatId) return true
+  const kid = await db.student.findFirst({
+    where: { id: student.id, parentChatId: chatId, archived: false },
+    select: { id: true },
+  })
+  return Boolean(kid)
+}
+
+/** تکالیف بازِ یک شاگرد — خط‌های آماده برای پیام /tareas */
+async function studentTaskLines(studentId: string, studentName: string): Promise<string[]> {
+  const tasks = await db.task.findMany({
+    where: { studentId, status: { in: ['pending', 'submitted'] } },
+    orderBy: { dueDate: 'asc' },
+    take: 12,
+    select: { title: true, status: true, dueDate: true },
+  })
+  if (tasks.length === 0) return [`${studentName} — چیزی باز نیست! 🎉 همهٔ تکالیف تحویل شده.`]
+  return tasks.map((t) => {
+    const badge = t.status === 'submitted' ? ' (تحویل داده — منتظر بررسی)' : ''
+    const due = t.dueDate ? ` — مهلت: ${formatJalali(t.dueDate)}` : ''
+    return `• ${escapeTelegramHtml(t.title)}${badge}${due}`
+  })
+}
+
+/** دستور /tareas — تکالیف بازِ خود شاگرد یا فرزندانِ والد (با دکمهٔ جزئیات هر تکلیف) */
+export async function handleTasksCommand(u: TelegramUpdate): Promise<void> {
+  const who = await whoIsChat(u.chatId)
+  if (!who) {
+    // اینجا فقط استاد/چنل می‌رسد — غریبه‌ها در گیتِ ورود جواب گرفته‌اند
+    await deliverPanel(u, 'این بخش برای شاگردها و والدینِ کلاس است 🙏')
+    return
+  }
+  if (who.role === 'student') {
+    const lines = await studentTaskLines(who.id, who.name)
+    const keyboard = await taskPickerKeyboard(who.id)
+    await deliverPanel(u, `<b>📚 تکالیف بازِ ${escapeTelegramHtml(who.name)}</b>\n\n${lines.join('\n')}`, keyboard || undefined)
+    return
+  }
+  // والد — تکالیف همهٔ فرزندان
+  const blocks: string[] = []
+  for (const kid of who.kids) {
+    const lines = await studentTaskLines(kid.id, kid.name)
+    blocks.push(`<b>📚 ${escapeTelegramHtml(kid.name)}</b>\n${lines.join('\n')}`)
+  }
+  await deliverPanel(u, blocks.join('\n\n'))
+}
+
+/** دکمه‌های انتخاب تکلیف باز (برای جزئیات/چک‌لیست/تحویل) — ۱۴/۱۳ */
+export async function taskPickerKeyboard(studentId: string, onlyPending = false): Promise<TgKeyboardButton[][] | null> {
+  const tasks = await db.task.findMany({
+    where: { studentId, status: onlyPending ? 'pending' : { in: ['pending', 'submitted'] } },
+    orderBy: { dueDate: 'asc' },
+    take: 8,
+    select: { id: true, title: true },
+  })
+  if (tasks.length === 0) return null
+  const rows: TgKeyboardButton[][] = []
+  for (let i = 0; i < tasks.length; i += 2) {
+    rows.push(
+      tasks.slice(i, i + 2).map((t) => ({
+        text: t.title.length > 28 ? t.title.slice(0, 27) + '…' : t.title,
+        callbackData: `tk:${t.id}`,
+      }))
+    )
+  }
+  // بازگشت استاندارد (نسخهٔ ۲۶): یک دکمهٔ بازگشت به «تکالیف»
+  rows.push([{ text: '🔙 بازگشت', callbackData: 'mn:tasks' }, { text: '🏠 خانه', callbackData: 'mn:home' }])
+  return rows
+}
+export function buildSubmissionTelegramText(studentName: string, taskTitle: string): string {
+  return `📥 تحویل تکلیف\n${studentName} — «${taskTitle}»\n${formatJalali(new Date())}`
+}
+
+export function buildCheckedTelegramText(
+  studentName: string,
+  taskTitle: string,
+  quality: number | null,
+  feedback: string | null
+): string {
+  const lines = [`✅ تکلیفت بررسی شد`, `«${taskTitle}»`]
+  if (quality) lines.push(`نمره: ${faDigits(quality)}/۵`)
+  if (feedback) lines.push(`بازخورد استاد: ${feedback}`)
+  return lines.join('\n')
+}
+
+export function buildReminderTelegramText(
+  studentName: string,
+  taskTitle: string,
+  dueDate: Date
+): string {
+  return `⏰ یادآوری تکلیف\nسلام ${studentName}، تکلیف «${taskTitle}» هنوز تحویل نشده.\nمهلت: ${formatJalali(dueDate)}`
+}
+/** ساعت و دقیقه به فارسی — برای کارت‌های کلاس */
+export function hhmm(d: Date): string {
+  const p = tehranParts(d)
+  return `${faDigits(String(p.h).padStart(2, '0'))}:${faDigits(String(p.min).padStart(2, '0'))}`
+}
+
+/** اعلان به گفتگوی استاد (اگر وصل باشد) — بی‌صدا اگر وصل نیست.
+ * نسخهٔ ۳۲ — ماتریس اعلان استاد: هر رویداد جداگانه روشن/خاموش می‌شود
+ * (Setting teacherNotifs)؛ کلیدهای قدیمیِ سراسری (notifySubmissions/notifyChecks)
+ * همچنان محترم‌اند (AND روی هر دو). event نده = همیشه بفرست (سیستمی/بحرانی). */
+export async function notifyTeacher(
+  html: string,
+  opts?: { event?: TeacherNotifKey; silent?: boolean }
+): Promise<boolean> {
+  try {
+    const t = await getTelegram()
+    if (!t?.botToken || !t.teacherChatId) return false
+    if (opts?.event) {
+      if (!(await teacherNotifOn(opts.event))) return false
+      // سازگاری با کلیدهای سراسری قدیمی
+      if (opts.event === 'submissions' && t.notifySubmissions === false) return false
+      if (opts.event === 'checks' && t.notifyChecks === false) return false
+    }
+    const r = await sendTelegramHtml(t.teacherChatId, html, { silent: opts?.silent })
+    return r.ok
+  } catch {
+    return false
+  }
+}
+// ——— گفتگوهای باز (منتظر پاسخ متنی) ———
+
+export interface TgConversation {
+  kind:
+    | 'task_time' // عدد دقیقهٔ تمرین
+    | 'session_time' // فاز ۲ (دور ۵۷) — عدد دقیقهٔ تمرینِ پس از کلاس (جلسه)
+    | 'session_propose' // پیشنهاد زمان کلاس
+    | 'task_ext' // تعداد روز تمدید مهلت (۱۷)
+    | 'session_absence' // دلیل غیبت (۲۷)
+    | 'submit' // تحویل تکلیف: متن/فایل (۱۳)
+    | 'teacher_reply' // متن پاسخ استاد به شاگرد (۵۵)
+    | 'pin_check' // رمز دستور حساس (۸۹)
+    | 'session_feedback' // نظر کوتاه پایان جلسه (۳۱)
+    | 'course_survey' // نظر متنی نظرسنجی ثبت‌نام دوره (دور ۴۱)
+    | 'student_note' // نکتهٔ تازهٔ شاگرد (فاز پنل‌ها — دکمهٔ «➕ نکتهٔ تازه»)
+    | 'ticket' // متن تیکت شاگرد (۳۲)
+    | 'ticket_reply' // پاسخ استاد به تیکت (۳۲)
+  refId: string
+  at: number
+}
+const conversations = new Map<string, TgConversation>()
+const CONVERSATION_TTL_MS = 10 * 60_000
+
+/** گفتگوی باز را مسلح کن (نسخهٔ ۳۲: صادرشده برای ماژول‌های جریان مثل تیکت) */
+export function setConversation(chatId: string, kind: TgConversation['kind'], refId: string): void {
+  conversations.set(chatId, { kind, refId, at: Date.now() })
+  if (conversations.size > 200) {
+    const cutoff = Date.now() - CONVERSATION_TTL_MS
+    for (const [k, v] of conversations) {
+      if (v.at < cutoff) conversations.delete(k)
+    }
+  }
+}
+
+export function takeConversation(chatId: string): TgConversation | null {
+  const c = conversations.get(chatId)
+  if (!c) return null
+  // گفتگوی استاد↔شاگرد (۱۲) پس از هر پیام دوباره مسلح می‌شود — TTL بلند، بدون حذف
+  if (c.kind !== 'teacher_reply') conversations.delete(chatId)
+  if (Date.now() - c.at > (c.kind === 'teacher_reply' ? 12 * 3600_000 : CONVERSATION_TTL_MS)) {
+    conversations.delete(chatId)
+    return null
+  }
+  return c
+}
+
+/** نگاه‌کردن بدون حذف — برای رسانه‌ای که در جریان تحویل می‌رسد (۱۳) */
+function peekConversation(chatId: string): TgConversation | null {
+  const c = conversations.get(chatId)
+  if (!c) return null
+  if (Date.now() - c.at > CONVERSATION_TTL_MS) {
+    conversations.delete(chatId)
+    return null
+  }
+  return c
+}
+
+export function dropConversation(chatId: string): void {
+  conversations.delete(chatId)
+}
+
+/** دور ۳۱ — کلیدواژه‌های خروج از جریان نیمه‌کاره (متن آزاد، بدون اسلش) */
+export const CONV_CANCEL_RE = /^(?:لغو|بی‌خیال|بیخیال|انصراف|کنسل|cancel)$/iu
+
+/**
+ * دور ۳۱ — /cancel: دکمهٔ قرمزِ همه‌جا. هر جریان نیمه‌کاره‌ای که در هر یک از
+ * سه موتور گفتگو (هسته، v5، v6) باز باشد بسته می‌شود و کاربر با اطمینان به
+ * منو برمی‌گردد — پیش از این، تنها راه فرار از «بنویس…» دکمهٔ پنل یا ماندن
+ * در فلوی نیمه‌کاره تا ۱۰ دقیقه (TTL) بود.
+ */
+export async function handleCancelCommand(u: TelegramUpdate): Promise<void> {
+  dropConversation(u.chatId)
+  try {
+    const v5 = await import('./telegram-v5')
+    v5.cancelV5Flow(u.chatId)
+  } catch { /* ماژول اختیاری است */ }
+  try {
+    const v6 = await import('./telegram-v6')
+    v6.cancelV6Flow(u.chatId)
+  } catch { /* ماژول اختیاری است */ }
+  await sendTelegramHtml(
+    u.chatId,
+    [
+      '✅ هر کاری در جریان بود لغو شد.',
+      'از 🏠 خانه یا دکمه‌های زیر ادامه بده.',
+    ].join('\n'),
+    { keyboard: await menuKeyboardFor(u.chatId) }
+  )
+}
+const spamTimestamps = new Map<string, number[]>()
+const SPAM_HOURLY_LIMIT = 6
+
+export function isSpammingChat(chatId: string): boolean {
+  const now = Date.now()
+  const list = (spamTimestamps.get(chatId) || []).filter((t) => now - t < 3600_000)
+  list.push(now)
+  spamTimestamps.set(chatId, list)
+  if (spamTimestamps.size > 500) {
+    for (const [k, v] of spamTimestamps) {
+      if (v.every((t) => now - t > 3600_000)) spamTimestamps.delete(k)
+    }
+  }
+  return list.length > SPAM_HOURLY_LIMIT
+}
+
+// ——— رسانهٔ در انتظارِ انتخاب تکلیف (۱۳) ———
+
+interface PendingMedia {
+  fileId: string
+  kind: NonNullable<TelegramUpdate['media']>['kind']
+  fileName?: string
+  mime?: string
+  at: number
+}
+const pendingMedia = new Map<string, PendingMedia>()
+const PENDING_MEDIA_TTL_MS = 10 * 60_000
+
+function storePendingMedia(chatId: string, m: NonNullable<TelegramUpdate['media']>): void {
+  pendingMedia.set(chatId, { ...m, at: Date.now() })
+  if (pendingMedia.size > 200) {
+    for (const [k, v] of pendingMedia) {
+      if (Date.now() - v.at > PENDING_MEDIA_TTL_MS) pendingMedia.delete(k)
+    }
+  }
+}
+
+export function takePendingMedia(chatId: string): PendingMedia | null {
+  const p = pendingMedia.get(chatId)
+  if (!p) return null
+  pendingMedia.delete(chatId)
+  if (Date.now() - p.at > PENDING_MEDIA_TTL_MS) return null
+  return p
+}
+// ————————— دور ۳۵ (چت v2): اینباکس گفتگوها، بازکردن گفتگو، پاسخ سریع —————————
+
+/** پیام‌های آزاد استاد چطور شمول خوانده‌شدن بگیرند؟ دکمهٔ chseen زیر پیام‌های
+ *  استاد به شاگرد می‌رسد؛ اینجا فقط مهر می‌زنیم — بدون پیام اضافه. */
+
+/** اینباکس استاد — آخرین گفتگوی هر شاگرد + نخوانده‌ها (دور ۳۵) */
+export async function handleChatInbox(u: TelegramUpdate): Promise<void> {
+  const { teacherInbox } = await import('./chat-store')
+  const items = await teacherInbox()
+  if (items.length === 0) {
+    await deliverPanel(u, 'هنوز گفتگویی ثبت نشده — وقتی شاگردی پیام بدهد اینجا می‌آید. 💬')
+    return
+  }
+  const totalUnread = items.reduce((a, b) => a + b.unread, 0)
+  const lines: string[] = [
+    totalUnread > 0
+      ? `💬 <b>گفتگوها</b> — ${faDigits(totalUnread)} پیام نخوانده در ${faDigits(items.filter((x) => x.unread > 0).length)} گفتگو 🟡`
+      : '💬 <b>گفتگوها</b> — همه خوانده شده ✅',
+  ]
+  const rows: TgKeyboardButton[][] = []
+  for (let i = 0; i < items.length && i < 12; i++) {
+    const it = items[i]
+    const unseen = it.unread > 0 ? ` <b>(${faDigits(it.unread)} نخوانده)</b>` : ''
+    lines.push(
+      `${it.unread > 0 ? '🟡' : '⚪️'} <b>${escapeTelegramHtml(it.name)}</b>${unseen}\n` +
+      `    ${escapeTelegramHtml(inboxPreview(it.lastBody, it.lastKind))} — <i>${formatJalaliWithWeekday(it.lastAt)}</i>`
+    )
+    rows.push([{ text: `${it.unread > 0 ? '🟡' : '💬'} ${it.name.slice(0, 24)}${it.unread > 0 ? ` (${faDigits(it.unread)})` : ''}`, callbackData: `chopen:${it.studentId}` }])
+  }
+  if (items.length > 12) lines.push(`… و ${faDigits(items.length - 12)} گفتگوی دیگر`)
+  await deliverPanel(u, lines.join('\n'), [...rows, [{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }]])
+}
+
+/** بازکردن گفتگوی یک شاگرد: تاریخچهٔ اخیر + گیرندهٔ فعال می‌شود + نخوانده‌ها خوانده */
+export async function handleChatOpen(u: TelegramUpdate, studentId: string): Promise<void> {
+  const { chatHistory } = await import('./chat-store')
+  const st = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, telegramChatId: true } })
+  if (!st) {
+    await deliverPanel(u, 'این شاگرد پیدا نشد.')
+    return
+  }
+  await markStudentThreadRead(st.id)
+  const hist = await chatHistory(st.id, 12)
+  const lines = [`💬 <b>گفتگو با ${escapeTelegramHtml(st.name)}</b> — آخرین پیام‌ها:`]
+  if (hist.length === 0) {
+    lines.push('هنوز پیامی ردوبدل نشده.')
+  } else {
+    for (const m of hist) {
+      const who = m.sender === 'teacher' ? '👤 استاد' : `🧑‍🎓 ${escapeTelegramHtml(st.name)}`
+      const body = m.kind === 'text' ? escapeTelegramHtml(m.body.slice(0, 160) || '…') : `[${inboxPreview(m.body, m.kind)}]`
+      // دور ۳۶ — زمینهٔ ریپلای در تاریخچه
+      const rctx = m.replyTo
+        ? `↩️ <i>در جواب ${m.replyTo.sender === 'teacher' ? 'پیام استاد' : 'پیام خودش'}${m.replyTo.kind === 'text' && m.replyTo.body ? `: ${escapeTelegramHtml(m.replyTo.body.slice(0, 40))}${m.replyTo.body.length > 40 ? '…' : ''}` : ''}</i> `
+        : ''
+      lines.push(`${who}: ${rctx}${body}`)
+    }
+  }
+  // گفتگوی فعال همین شاگرد می‌شود (اگر تلگرامش وصل است)
+  if (st.telegramChatId) {
+    setConversation(u.chatId, 'teacher_reply', st.telegramChatId)
+    await setTeacherReplyTarget(st.id)
+    lines.push('\n<i>گفتگو باز شد — هر چه بنویسی/بفرستی مستقیم به او می‌رود.</i>')
+  } else {
+    lines.push('\n⚠️ تلگرام این شاگرد وصل نیست — پاسخ فقط در تاریخچه ثبت می‌شود.')
+  }
+  await deliverPanel(
+    u,
+    lines.join('\n'),
+    [
+      ...quickReplyRows(studentId),
+      [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
+      [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
+    ]
+  )
+}
+
+/** ارسال پاسخ سریع — همان مسیر ثبت/رسیدِ پیام متنی استاد */
+export async function handleQuickReply(u: TelegramUpdate, studentId: string, idx: number): Promise<void> {
+  const text = QUICK_REPLIES[idx] ?? QUICK_REPLIES[0]
+  const st = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, telegramChatId: true } })
+  if (!st) {
+    await deliverPanel(u, 'شاگرد پیدا نشد.')
+    return
+  }
+  let delivered = false
+  if (st.telegramChatId) {
+    const r = await sendTelegramHtml(st.telegramChatId, `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(text)}`, {
+      keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]],
+    })
+    delivered = r.ok
+  }
+  await recordChatMessage({ studentId: st.id, sender: 'teacher', body: text, kind: 'text', fromRole: 't', delivered })
+  await markStudentThreadRead(st.id)
+  if (st.telegramChatId) {
+    setConversation(u.chatId, 'teacher_reply', st.telegramChatId)
+    await setTeacherReplyTarget(st.id)
+  }
+  await deliverPanel(
+    u,
+    delivered
+      ? `✅ رسید به ${escapeTelegramHtml(st.name)}\n<i>گفتگو باز است — ادامه بده.</i>`
+      : 'ارسال نشد 🙈 تلگرام این شاگرد وصل نیست یا بلاک کرده.',
+    [
+      ...quickReplyRows(studentId),
+      [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
+      [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
+    ]
+  )
+}
+
+/**
+ * دور ۳۵ (چت v2) — رسانهٔ استاد در گفتگوی فعال: فورواردِ عینی به چت شاگرد.
+ * قبلاً استاد اصلاً نمی‌توانست عکس/ویس بفرستد («از پنل مدیریت» می‌گرفت) و
+ * توضیحِ صوتی/تصویری — مهم‌ترین ابزار معلم زبان — در گفتگو غایب بود.
+ * ترتیب: فوروارد تلگرامی (ارزان و بی‌افت کیفیت) → بازارسال بافر → خطای روشن.
+ */
+async function handleTeacherChatMedia(u: TelegramUpdate): Promise<void> {
+  // دور ۳۶ — ریپلای بومی استاد بر گیرندهٔ فعال مقدم است (مثل متن)
+  let target = await getTeacherReplyTarget()
+  let replyToId: string | null = null
+  if (u.replyToMessageId) {
+    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
+    if (src) {
+      const st = await db.student.findUnique({ where: { id: src.studentId }, select: { id: true, name: true, telegramChatId: true } })
+      if (st?.telegramChatId) {
+        target = { studentId: st.id, name: st.name, chatId: st.telegramChatId }
+        replyToId = src.id
+      }
+    }
+  }
+  const media = u.media
+  if (!target) {
+    await sendTelegramHtml(
+      u.chatId,
+      'برای فرستادن فایل، اول گیرنده را انتخاب کن — از «💬 گفتگوها» یا بنویسش تا شاگردها بیایند.',
+      { keyboard: teacherMenuButtons() }
+    )
+    return
+  }
+  if (!media) {
+    await sendTelegramHtml(u.chatId, 'فایلی پیدا نشد — دوباره بفرستش.')
+    return
+  }
+  // پیام مبنا برای ریپلایِ بومی در چت شاگرد
+  let nativeReplyId: number | null = null
+  if (replyToId) {
+    const dst = await db.chatMessage.findUnique({ where: { id: replyToId }, select: { tgMsgIdStudent: true } })
+    nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
+  }
+  const kindFa: Record<string, string> = {
+    photo: '📷 عکس', voice: '🎙 ویس', audio: '🎵 صدا', video: '🎬 ویدیو',
+    document: '📎 فایل', animation: '🎞 گیف', sticker: '🖼 استیکر', video_note: '🎥 ویدیو-پیام',
+  }
+  let delivered = false
+  let sentMsgId: number | undefined
+  // دور ۳۸ — آلبوم استاد: «یک» ردیف چت برای کل آلبوم + فوروارد ترتیبی همهٔ
+  // اعضا (تلگرام فوروارد پیام‌های هم‌گروه را آلبوم بازسازی می‌کند). ثبت قبل
+  // از ارسال تا مُهرِ همهٔ اعضا روی همین ردیف بنشیند و ویرایش کپشن هم همین‌جا.
+  const album = u.albumMedia && u.albumMedia.length > 1 ? u.albumMedia : null
+  const albumRec = album
+    ? await recordChatMessage({
+        studentId: target.studentId, sender: 'teacher',
+        body: u.text.slice(0, 1000), kind: media.kind,
+        fileId: media.fileId, fileName: media.fileName ?? null, mime: media.mime ?? null,
+        fromRole: 't', delivered: true, replyToId,
+        isEdit: u.isEdit, srcMsgId: u.albumCaptionMsgId != null ? BigInt(u.albumCaptionMsgId) : null, srcChatId: u.chatId,
+      })
+    : null
+  if (albumRec && albumRec.ok && albumRec.edited) {
+    void sendTelegramHtml(target.chatId, `✏️ <i>استاد کپشن آلبوم را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`)
+    return
+  }
+  if (album && !nativeReplyId) {
+    let fwdOk = 0
+    const sentIds: number[] = []
+    for (const member of album) {
+      const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: target.chatId, from_chat_id: u.chatId, message_id: member.messageId })
+      if (fr.ok && fr.result?.message_id) {
+        fwdOk++
+        sentIds.push(fr.result.message_id)
+      }
+    }
+    delivered = fwdOk === album.length
+    sentMsgId = sentIds[0]
+    // مُهر همهٔ اعضا روی همان ردیفِ واحد آلبوم
+    if (fwdOk && albumRec?.ok) for (const mid of sentIds) void stampChatMsgTgId(albumRec.id, 'student', mid)
+  } else if (u.messageId && !nativeReplyId) {
+    const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: target.chatId, from_chat_id: u.chatId, message_id: u.messageId })
+    delivered = fr.ok
+    sentMsgId = fr.ok ? fr.result?.message_id : undefined
+  }
+  // ۲) بازارسال بافر (فوروارد شکست خورد یا ریپلای بومی لازم است)
+  if (!delivered) {
+    const buffer = await downloadTelegramFile(media.fileId)
+    if (buffer) {
+      const fileName = media.fileName || `file-${Date.now()}`
+      const r = await sendTelegramFile(target.chatId, buffer, fileName, media.mime || 'application/octet-stream', {
+        caption: u.text ? `💬 پیام استاد: ${u.text.slice(0, 200)}` : undefined,
+        replyToMessageId: nativeReplyId ?? undefined,
+      })
+      delivered = r.ok
+      sentMsgId = r.messageId
+    }
+  }
+  // ۳) فورواردِ موفقِ بدون ریپلای که ریپلای لازم داشت → متن زمینه می‌چسبد
+  if (delivered && nativeReplyId && sentMsgId == null) {
+    void sendTelegramHtmlWithReply(
+      target.chatId,
+      `↩️ <i>در جواب پیام شما</i>\n${escapeTelegramHtml(u.text.slice(0, 300)) || '📎 فایل'}`,
+      nativeReplyId
+    )
+  }
+  // ثبت در تاریخچهٔ گفتگو (چت v2) + خواندن نخوانده‌ها + نگاشت دو طرف (دور ۳۶)
+  // دور ۳۸ — آلبوم همین‌جا بالاتر ثبت شده (یک ردیف برای کل آلبوم)؛ دوباره ثبت نمی‌شود
+  if (!albumRec) {
+    await recordChatMessage({
+      studentId: target.studentId, sender: 'teacher',
+      body: u.text.slice(0, 1000), kind: media.kind,
+      fileId: media.fileId, fileName: media.fileName ?? null, mime: media.mime ?? null,
+      fromRole: 't', delivered, replyToId,
+      tgMsgIdStudent: delivered && sentMsgId ? BigInt(sentMsgId) : null,
+      isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
+    })
+  }
+  await markStudentThreadRead(target.studentId)
+  setConversation(u.chatId, 'teacher_reply', target.chatId)
+  await sendTelegramHtml(
+    u.chatId,
+    delivered
+      ? `✅ ${kindFa[media.kind] || 'فایل'} به ${escapeTelegramHtml(target.name)} رسید\n<i>گفتگو باز است — متن و فایل بعدی هم به او می‌رود.</i>`
+      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
+    {
+      keyboard: [
+        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
+        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
+      ],
+    }
+  )
+  void (await import('./sync')).kickSync()
+}
+
+/** رسانهٔ رسیده از شاگرد → جریان تحویل یا انتخاب تکلیف (۱۳) */
+export async function handleIncomingMedia(u: TelegramUpdate): Promise<void> {
+  const t = await getTelegram()
+  if (t?.teacherChatId && u.chatId === t.teacherChatId) {
+    // دور ۳۵ (چت v2) — رسانهٔ دولطرفه: استاد هم عکس/ویس/فایل در گفتگوی فعال
+    // می‌فرستد. اگر گفتگویی باز نباشد، همان راهنمای قبلی می‌آید.
+    await handleTeacherChatMedia(u)
+    return
+  }
+  const who = await whoIsChat(u.chatId)
+  if (!who) return // غریبه — گیت ورود قبلاً جواب داده
+  // دور ۳۶ — رسانهٔ بدون فایل (موقعیت/مخاطب/نظرسنجی): تکلیف نیست، پیام گفتگوست.
+  // مستقیم همان مسیر «فایل آزاد» می‌رود: ثبت تاریخچه + فوروارد به استاد.
+  if (!u.media && u.meta && who.role === 'student') {
+    await sendFreeMediaToTeacher(u, who)
+    return
+  }
+  if (who.role !== 'student') {
+    await sendTelegramHtml(u.chatId, 'برای تحویل تکلیف، فایل را از گفتگوی خودِ شاگرد بفرست 🙏', { keyboard: mainKeyboard() })
+    return
+  }
+  const conv = peekConversation(u.chatId)
+  if (conv && conv.kind === 'submit') {
+    dropConversation(u.chatId)
+    await processSubmissionMedia(u, who, conv.refId)
+    return
+  }
+  // تکلیف انتخاب نشده — رسانه را نگه دار و بپرس
+  storePendingMedia(u.chatId, u.media!)
+  const keyboard = await taskPickerKeyboard(who.id, true)
+  if (!keyboard) {
+    pendingMedia.delete(u.chatId)
+    // نسخهٔ ۳۳ — تکلیف بازی نیست: فایل آزاد مستقیم برای استاد می‌رود (هر محتوایی، نه فقط متن)
+    await sendFreeMediaToTeacher(u, who)
+    return
+  }
+  // نسخهٔ ۳۳ — «فایل تکلیف نیست» هم گزینه است: هر فایلی مستقیم به استاد می‌رسد
+  const withFree: TgKeyboardButton[][] = [...keyboard]
+  withFree.splice(Math.max(0, withFree.length - 1), 0, [
+    { text: '📤 فایل تکلیف نیست — بفرست به استاد', callbackData: 'ff:1' },
+  ])
+  await sendTelegramHtml(
+    u.chatId,
+    '📤 گرفتمش! این فایل برای <b>کدام تکلیف</b> است؟\n(اگر تکلیف نیست، دکمهٔ آخر را بزن)',
+    { keyboard: withFree }
+  )
+}
+
+/**
+ * نسخهٔ ۳۳ — فایل آزاد شاگرد → استاد (هر نوع محتوا، بدون تکلیف).
+ * همان حکمِ پیام آزاد متنی: ماتریس اعلان استاد (studentMsg)، ضد-اسپمِ ساعتی،
+ * «گیرندهٔ فعال» برای پاسخ استاد و دکمهٔ «پاسخ به شاگرد» زیر فایل.
+ * اولویت ارسال: فورواردِ خودِ پیام (بدون دانلود) → دانلود و ارسال مجدد.
+ */
+export async function sendFreeMediaToTeacher(
+  u: TelegramUpdate,
+  who: { id: string; name: string },
+  presetMedia?: PendingMedia | null
+): Promise<void> {
+  const t = await getTelegram()
+  if (isSpammingChat(u.chatId)) {
+    await deliverPanel(u, 'آهسته‌تر 🙏 فایل‌های زیادی در ساعت فرستادی — کمی بعد دوباره بفرست.')
+    void logBotEvent({ kind: 'spam', title: 'فایل آزاد بیش از حد', chatId: u.chatId })
+    return
+  }
+  if (!t?.teacherChatId) {
+    await sendTelegramHtml(u.chatId, 'فایلت ثبت شد — ولی گفتگوی استاد هنوز به ربات وصل نیست 🙏', { keyboard: mainKeyboard() })
+    return
+  }
+  if (!(await teacherNotifOn('studentMsg'))) {
+    await sendTelegramHtml(u.chatId, 'فایلت ثبت شد — ولی استاد اعلان پیام شاگرد را خاموش کرده است 🙏', { keyboard: mainKeyboard() })
+    return
+  }
+  const media = presetMedia || u.media
+  // دور ۳۶ — رسانهٔ بدون فایل: meta جایگزین media است؛ فورواردِ خودِ پیام
+  // (messageId) موقعیت/مخاطب/نظرسنجی را عیناً به استاد می‌رساند.
+  if (!media && !u.meta) {
+    await sendTelegramHtml(u.chatId, 'فایلی برای ارسال پیدا نشد — دوباره بفرستش.', { keyboard: mainKeyboard() })
+    return
+  }
+  // گفتگوی پیوسته: پاسخ بعدی استاد بدون دکمه به همین شاگرد می‌رسد
+  await setTeacherReplyTarget(who.id)
+  const kindFa: Record<string, string> = {
+    photo: 'عکس', voice: 'ویس', audio: 'صدا', video: 'ویدیو',
+    document: 'فایل', animation: 'گیف', sticker: 'استیکر', video_note: 'ویدیو-پیام',
+    // دور ۳۶ — رسانه‌های بدون فایل
+    location: '📍 موقعیت', contact: '👤 مخاطب', poll: '📊 نظرسنجی',
+  }
+  const label = escapeTelegramHtml(who.name)
+  // دور ۳۶ — ریپلای بومی شاگرد روی پیام/فایل قبلی استاد → زمینهٔ «↩️ در جواب…»
+  let replyCtx = ''
+  let replyToId: string | null = null
+  if (u.replyToMessageId) {
+    const src = await findTeacherMsgByStudentTgId(who.id, u.replyToMessageId)
+    if (src) {
+      replyToId = src.id
+      const full = await db.chatMessage.findUnique({ where: { id: src.id }, select: { body: true, kind: true } })
+      if (full && full.kind === 'text' && full.body) {
+        replyCtx = `↩️ <i>در جواب پیام خودم: ${escapeTelegramHtml(full.body.slice(0, 80))}${full.body.length > 80 ? '…' : ''}</i>\n`
+      } else if (full) {
+        replyCtx = `↩️ <i>در جواب ${inboxPreview(full.body, full.kind)}ی خودم</i>\n`
+      }
+    }
+  }
+  // دور ۳۶ — پیش‌ثبت در تاریخچه (رسانهٔ شاگرد هم مثل متن ماندگار است)؛
+  // بعد از فوروارد موفق، message_id نسخهٔ استاد مهر می‌خورد.
+  // دور ۳۷ — ویرایش کپشن رسانه: ردیف همان پیام به‌روزرسانی می‌شود و به‌جای
+  // فوروارد تکراری، اطلاع ✏️ می‌رود (کپشن بدون فایل معنا ندارد — متن کافی است).
+  // دور ۳۸ — آلبوم: «یک» ردیف برای کل آلبوم. kind عکس/ویدئوی عضو اول، کپشن
+  // متن ردیف، و srcMsgId = پیامِ کپشن‌دار (کلید ویرایش). مُهر همهٔ اعضا بعد
+  // از فوروارد روی همین ردیف می‌نشیند.
+  const isAlbum = Boolean(u.albumMedia && u.albumMedia.length > 1 && !presetMedia)
+  const rec = await recordChatMessage({
+    studentId: who.id, sender: 'student',
+    body: (u.text || (u.meta ? u.meta.text : '')).slice(0, 1000),
+    kind: u.meta ? u.meta.kind : (media ? media.kind : 'text'),
+    fileId: media?.fileId ?? null, fileName: media?.fileName ?? null, mime: media?.mime ?? null,
+    fromRole: 's', delivered: Boolean(t?.teacherChatId), replyToId,
+    isEdit: u.isEdit,
+    srcMsgId: isAlbum
+      ? (u.albumCaptionMsgId != null ? BigInt(u.albumCaptionMsgId) : null)
+      : (u.messageId != null ? BigInt(u.messageId) : null),
+    srcChatId: u.chatId,
+  })
+  if (rec.ok && rec.edited) {
+    if (t?.teacherChatId) {
+      void sendTelegramHtml(
+        t.teacherChatId,
+        `✏️ <b>${escapeTelegramHtml(who.name)}</b> کپشن رسانه‌اش را ویرایش کرد:\n\n${escapeTelegramHtml((u.text || u.meta?.text || '…').slice(0, 800))}`
+      )
+    }
+    await deliverPanel(u, 'ویرایشش ثبت شد ✅')
+    await rememberSeenChat(u, who.name)
+    return
+  }
+  const album = isAlbum ? u.albumMedia! : null
+  const hdr = u.meta
+    ? `📤 <b>${label}</b> — ${kindFa[u.meta.kind] || 'رسانه'}${u.meta.text ? `: ${escapeTelegramHtml(u.meta.text.slice(0, 120))}` : ''}`
+    : album
+      ? `📤 <b>آلبوم از ${label}</b> (${album.length} رسانه)${u.text ? ` — ${escapeTelegramHtml(u.text.slice(0, 120))}` : ''}`
+      : `📤 <b>فایل از ${label}</b> (${kindFa[media?.kind || ''] || 'فایل'}) — تکلیف نیست`
+  void sendTelegramHtml(
+    t.teacherChatId,
+    `${hdr}\n${replyCtx}`,
+    // دور ۳۶ — پاسخ سریع زیر فورواردِ رسانه هم (مثل متن)
+    {
+      keyboard: [
+        [{ text: `💬 پاسخ به ${label.slice(0, 20)}`, callbackData: `reply:${u.chatId}` }],
+        ...quickReplyRows(who.id),
+      ],
+    }
+  )
+  let delivered = false
+  // دور ۳۸ — آلبوم: همهٔ اعضا یک‌جا با فوروارد ترتیبی — تلگرام پیام‌های
+  // هم‌گروه را در چت مقصد به‌صورت آلبوم بازسازی می‌کند.
+  if (album) {
+    let fwdOk = 0
+    const sentIds: number[] = []
+    for (const member of album) {
+      const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: t.teacherChatId, from_chat_id: u.chatId, message_id: member.messageId })
+      if (fr.ok && fr.result?.message_id) {
+        fwdOk++
+        sentIds.push(fr.result.message_id)
+      }
+    }
+    delivered = fwdOk === album.length
+    // مُهر همهٔ اعضا: ریپلای استاد روی «هر» عکس آلبوم به همین ردیف وصل می‌شود
+    if (fwdOk && rec.ok) for (const mid of sentIds) void stampChatMsgTgId(rec.id, 'teacher', mid)
+  } else if (!presetMedia && u.messageId) {
+    const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: t.teacherChatId, from_chat_id: u.chatId, message_id: u.messageId })
+    delivered = fr.ok
+    // دور ۳۶ — مُهر message_id فوروارد روی ردیف ثبت‌شده (ریپلای بومی استاد)
+    if (fr.ok && rec.ok && fr.result?.message_id) {
+      void stampChatMsgTgId(rec.id, 'teacher', fr.result.message_id)
+    }
+  }
+  if (!delivered) {
+    if (u.meta && !media) {
+      // بازسازی متنی وقتی فوروارد نشد — محتوا از بین نمی‌رود
+      const r = await sendTelegramHtml(t.teacherChatId, `📤 <b>${label}</b> — ${kindFa[u.meta.kind] || 'رسانه'}: ${escapeTelegramHtml(u.meta.text.slice(0, 200))}`)
+      delivered = r.ok
+      if (r.ok && rec.ok) void stampChatMsgTgId(rec.id, 'teacher', r.messageId)
+    } else if (media) {
+      void sendChatAction(t.teacherChatId, 'upload_document')
+      const buffer = await downloadTelegramFile(media.fileId)
+      if (buffer) {
+        const fileName =
+          media.fileName ||
+          (media.kind === 'photo' ? `photo-${Date.now()}.jpg` : media.kind === 'voice' ? `voice-${Date.now()}.ogg` : `file-${Date.now()}`)
+        const r = await sendTelegramFile(t.teacherChatId, buffer, fileName, media.mime || 'application/octet-stream', {
+          caption: `📤 ${label}`,
+        })
+        delivered = r.ok
+        if (r.ok && rec.ok) void stampChatMsgTgId(rec.id, 'teacher', r.messageId)
+      }
+    }
+  }
+  await deliverPanel(
+    u,
+    delivered
+      ? '📤 فایلت به استاد رسید ✅\nاگر جواب بدهد همین‌جا خبرت می‌کنم.'
+      : 'فایل ثبت شد ولی الان به استاد نرسید 🙈 — دوباره بفرستش.'
+  )
+  await rememberSeenChat(u, who.name)
+  void logBotEvent({ kind: 'info', title: `فایل آزاد: ${who.name} (${u.meta ? u.meta.kind : media?.kind || 'text'})`, chatId: u.chatId, studentId: who.id })
+}
+
+/** ذخیرهٔ رسانه به‌عنوان تحویل تکلیف — ۱۳ */
+export async function processSubmissionMedia(
+  u: TelegramUpdate,
+  who: { id: string; name: string },
+  taskId: string,
+  presetMedia?: PendingMedia
+): Promise<void> {
+  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true, submission: true } })
+  if (!task || task.studentId !== who.id) {
+    await sendTelegramHtml(u.chatId, 'این تکلیف مالِ تو نیست 🤔', { keyboard: mainKeyboard() })
+    return
+  }
+  const gate = await submissionGate(u, task)
+  if (!gate) return
+
+  const media = presetMedia || (u.media ? { ...u.media } : null)
+  if (!media) {
+    setConversation(u.chatId, 'submit', taskId)
+    await sendTelegramHtml(u.chatId, 'فایل یا متن تحویلت را بفرست.')
+    return
+  }
+  await sendTelegramHtml(u.chatId, '⏳ دارم فایلت را می‌گیرم…')
+  const buffer = await downloadTelegramFile(media.fileId)
+  if (!buffer) {
+    storePendingMedia(u.chatId, media)
+    setConversation(u.chatId, 'submit', taskId)
+    await sendTelegramHtml(u.chatId, 'فایل را نتوانستم بگیرم 🙈 دوباره بفرستش (حجمش باید زیر ۲۰ مگابایت باشد).')
+    return
+  }
+  const isAudio = (media.mime || '').startsWith('audio/') || media.kind === 'voice'
+  const fileName =
+    media.fileName ||
+    (media.kind === 'photo' ? `photo-${Date.now()}.jpg` : media.kind === 'voice' ? `voice-${Date.now()}.ogg` : `file-${Date.now()}`)
+  const mime = media.mime || 'application/octet-stream'
+
+  const { saveFile, getOrCreateStudentDriveFolder } = await import('./storage')
+  const folder = await getOrCreateStudentDriveFolder(task.student)
+  let storedKey: string
+  try {
+    storedKey = await saveFile(buffer, fileName, mime, { compressAudio: true, driveFolderId: folder })
+  } catch {
+    await sendTelegramHtml(u.chatId, 'ذخیرهٔ فایل ناموفق بود 🙈 دوباره امتحان کن.', { keyboard: mainKeyboard() })
+    return
+  }
+
+  const subData = {
+    driveLink: task.submission?.driveLink ?? null,
+    note: u.text ? u.text.slice(0, 500) : task.submission?.note ?? null,
+    fileName: isAudio ? (task.submission?.fileName ?? null) : fileName,
+    filePath: isAudio ? (task.submission?.filePath ?? null) : storedKey,
+    audioPath: isAudio ? storedKey : (task.submission?.audioPath ?? null),
+    audioName: isAudio ? fileName : (task.submission?.audioName ?? null),
+    submittedAt: new Date(),
+  }
+  await db.submission.upsert({ where: { taskId: task.id }, update: subData, create: { taskId: task.id, ...subData } })
+  await db.task.update({ where: { id: task.id }, data: { status: 'submitted' } })
+  await db.taskEdit.create({ data: { taskId: task.id, summary: `تحویل از تلگرام (${media.kind})` } }).catch(() => {})
+
+  await sendTelegramHtml(
+    u.chatId,
+    `📤 تحویل «<b>${escapeTelegramHtml(task.title)}</b>» ثبت شد ✅\nممنون! استاد خبردار شد — نتیجهٔ بررسی را همین‌جا می‌فرستم.`,
+    { keyboard: mainKeyboard() }
+  )
+  void logBotEvent({ kind: 'info', title: `تحویل از تلگرام: ${who.name} — ${task.title}`, chatId: u.chatId, studentId: who.id })
+
+  // اطلاع به استاد: متن + خودِ فایل (۶۲)
+  const t = await getTelegram()
+  if (t?.teacherChatId) {
+    void sendTelegramHtml(t.teacherChatId, `📥 <b>تحویل از تلگرام</b>\n${escapeTelegramHtml(who.name)} — «${escapeTelegramHtml(task.title)}»`)
+    void sendTelegramFile(t.teacherChatId, buffer, fileName, mime, { caption: `📤 ${escapeTelegramHtml(who.name)} — ${escapeTelegramHtml(task.title)}` })
+  }
+
+  await runSubmissionSideEffects(task.id)
+
+  // ——— آپلود خودکار در گوگل درایوِ خودِ شاگرد (نسخهٔ ۱۵) ———
+  void maybeUploadToStudentDrive(task, buffer, fileName, mime)
+}
+
+/**
+ * آپلود خودکار تحویل در گوگل درایوِ شخصیِ شاگرد (نسخهٔ ۱۵).
+ * اگر شاگرد وصل نباشد، بی‌صدا رد می‌شود — تحویلِ داخل ربات/پنل همیشه کامل است.
+ */
+async function maybeUploadToStudentDrive(
+  task: { id: string; title: string; studentId: string },
+  buffer: Buffer,
+  fileName: string,
+  mime: string
+): Promise<void> {
+  try {
+    const { getStudentDrive, uploadToStudentDrive } = await import('./student-drive')
+    const conn = await getStudentDrive(task.studentId)
+    if (!conn) return // وصل نیست — بی‌صدا رد شو
+    const r = await uploadToStudentDrive(task.studentId, buffer, fileName, mime, task.title)
+    if (r.ok && r.link) {
+      await db.submission.update({ where: { taskId: task.id }, data: { studentDriveLink: r.link } }).catch(() => {})
+      const s = await db.student.findUnique({ where: { id: task.studentId }, select: { telegramChatId: true } })
+      if (s?.telegramChatId) {
+        void sendTelegramHtml(
+          s.telegramChatId,
+          [
+            `☁️ فایلت در <b>گوگل درایو خودت</b> هم ذخیره شد ✅`,
+            `پوشه: <code>Spanish_Academy_Homework</code> (با تاریخ امروز)`,
+            escapeTelegramHtml(r.link),
+          ].join('\n')
+        ).catch(() => {})
+      }
+    } else if (r.reason && r.reason !== 'not-connected' && r.reason !== 'drive-not-configured') {
+      // خطای واقعی — تحویلِ اصلی سالم است؛ فقط خبر می‌دهیم درایو پایش مشکل دارد
+      const s = await db.student.findUnique({ where: { id: task.studentId }, select: { telegramChatId: true } })
+      if (s?.telegramChatId) {
+        void sendTelegramHtml(
+          s.telegramChatId,
+          `☁️ ذخیرهٔ فایل در گوگل درایوت الان نشد (${escapeTelegramHtml(String(r.reason).slice(0, 80))}) — تحویلت داخل ربات کامل ثبت شد. بعداً خودکار دوباره امتحان می‌کنم.`
+        ).catch(() => {})
+      }
+    }
+  } catch { /* هرگز نباید مسیرِ اصلیِ تحویل را خراب کند */ }
+}
+
+/** متنِ شاگرد در جریان تحویل → ثبت به‌عنوان پیام تحویل (۱۳) */
+export async function handleSubmitText(u: TelegramUpdate, taskId: string): Promise<void> {
+  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true, submission: true } })
+  if (!task) {
+    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
+    return
+  }
+  const who = await whoIsChat(u.chatId)
+  if (!who || who.role !== 'student' || who.id !== task.studentId) {
+    await sendTelegramHtml(u.chatId, '🔒 تحویل فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
+    return
+  }
+  const gate = await submissionGate(u, task)
+  if (!gate) return
+  const note = u.text.slice(0, 500)
+  const subData = {
+    driveLink: task.submission?.driveLink ?? null,
+    note,
+    fileName: task.submission?.fileName ?? null,
+    filePath: task.submission?.filePath ?? null,
+    audioPath: task.submission?.audioPath ?? null,
+    audioName: task.submission?.audioName ?? null,
+    submittedAt: new Date(),
+  }
+  await db.submission.upsert({ where: { taskId: task.id }, update: subData, create: { taskId: task.id, ...subData } })
+  await db.task.update({ where: { id: task.id }, data: { status: 'submitted' } })
+  await db.taskEdit.create({ data: { taskId: task.id, summary: 'تحویل متنی از تلگرام' } }).catch(() => {})
+  await sendTelegramHtml(
+    u.chatId,
+    `📤 ثبت شد ✅ پیامِ تحویلت برای «<b>${escapeTelegramHtml(task.title)}</b>» ذخیره شد.\nاگر فایل/عکس/ویس هم داری، همین‌جا بفرست تا اضافه شود.`,
+    { keyboard: mainKeyboard() }
+  )
+  void logBotEvent({ kind: 'info', title: `تحویل متنی: ${who.name} — ${task.title}`, chatId: u.chatId, studentId: who.id })
+  // نسخهٔ ۳۲ — اعلان تحویل رسانه هم از ماتریس استاد می‌گذرد (قبلاً بی‌دکمه روشن می‌شد)
+  void notifyTeacher(`📥 <b>${escapeTelegramHtml(who.name)}</b> «${escapeTelegramHtml(task.title)}» را از تلگرام تحویل داد:\n«${escapeTelegramHtml(note.slice(0, 300))}»`, { event: 'submissions' })
+  await runSubmissionSideEffects(task.id)
+
+  // ——— نسخهٔ ۱۵: متنِ تحویل هم در درایوِ خودِ شاگرد ذخیره می‌شود ———
+  void maybeUploadToStudentDrive(
+    task,
+    Buffer.from(`📚 ${task.title}\n\n— پاسخ من —\n\n${note}`, 'utf8'),
+    `respuesta-${Date.now()}.txt`,
+    'text/plain'
+  )
+}
+
+/** قفل‌های تحویل (مهلت/بررسی‌شده/وابستگی) — مشابه صفحهٔ شاگرد */
+export async function submissionGate(u: TelegramUpdate, task: { dueDate: Date | null; status: string; dependsOnTaskId: string | null; title: string }): Promise<boolean> {
+  if (task.dueDate && task.dueDate.getTime() < Date.now()) {
+    await sendTelegramHtml(
+      u.chatId,
+      '⏰ مهلت این تکلیف گذشته است. اگر وقت بیشتری لازم داری، دکمهٔ «مهلتم کم است» را در کارت تکلیف بزن تا استاد تمدیدش کند.'
+    )
+    return false
+  }
+  if (task.status === 'checked') {
+    await sendTelegramHtml(u.chatId, 'این تکلیف بررسی و نمره‌گذاری شده است ✅ برای تغییرش با استاد هماهنگ کن.')
+    return false
+  }
+  if (task.dependsOnTaskId) {
+    const dep = await db.task.findUnique({ where: { id: task.dependsOnTaskId } })
+    if (dep && dep.status !== 'submitted' && dep.status !== 'checked') {
+      await sendTelegramHtml(u.chatId, `🔒 این تکلیف هنوز باز نشده — اول «${escapeTelegramHtml(dep.title)}» را تحویل بده.`)
+      return false
+    }
+  }
+  return true
+}
+
+/** اثرهای جانبی مشترکِ هر تحویل (وب و تلگرام): XP، نشان، والد، وابسته، جفتی */
+export async function runSubmissionSideEffects(taskId: string): Promise<void> {
+  const task = await db.task.findUnique({
+    where: { id: taskId },
+    include: { student: true, submission: true },
+  })
+  if (!task || !task.submission) return
+  const onTime = task.dueDate ? task.submission.submittedAt.getTime() <= task.dueDate.getTime() : true
+
+  // ——— XP تحویل (۴۳): +۵ پایه، +۵ اگر به‌موقع ———
+  const f = await getBotFeatures()
+  if (f.xpEnabled) {
+    await db.student.update({ where: { id: task.studentId }, data: { xp: { increment: onTime ? 10 : 5 } } }).catch(() => {})
+  }
+
+  // ——— نشان‌های تازه (۴۵) ———
+  void checkAndNotifyBadges(task.studentId).catch(() => {})
+
+  // ——— والد: اعلان لحظه‌ای تحویل (۶۵) ———
+  if (task.student.parentChatId && f.parentInstant) {
+    void sendTelegramHtml(
+      task.student.parentChatId,
+      `📥 <b>${escapeTelegramHtml(task.student.name)}</b> تکلیف «${escapeTelegramHtml(task.title)}» را ${onTime ? '<b>به‌موقع</b>' : ''} تحویل داد ✅`
+    )
+  }
+
+  // ——— بازشدن تکلیف وابسته (۲۱) ———
+  const dependents = await db.task.findMany({
+    where: { dependsOnTaskId: taskId, studentId: task.studentId },
+    select: { id: true, title: true },
+  })
+  if (task.student.telegramChatId) {
+    for (const dep of dependents) {
+      void sendTelegramHtml(task.student.telegramChatId, `🔓 تکلیف بعدی‌ات باز شد: «<b>${escapeTelegramHtml(dep.title)}</b>»`)
+    }
+  }
+
+  // ——— تمرین جفتی: نتیجهٔ هر دو (۲۲) ———
+  if (task.pairId) await notifyPairResults(task.pairId).catch(() => {})
+}
+
+/** وقتی هر دو عضو تمرین جفتی تحویل دادند — نتیجه به هر دو (۲۲) */
+async function notifyPairResults(pairId: string): Promise<void> {
+  const f = await getBotFeatures()
+  if (!f.pairNotify) return
+  const tasks = await db.task.findMany({
+    where: { pairId },
+    include: { student: true, submission: true },
+  })
+  if (tasks.length < 2) return
+  const allSubmitted = tasks.every((t) => t.submission)
+  if (!allSubmitted) {
+    // اطلاع به هنوز-تحویل‌نداده‌ها
+    for (const t of tasks) {
+      if (t.submission || !t.student.telegramChatId) continue
+      const partner = tasks.find((x) => x.id !== t.id)
+      if (partner) {
+        void sendTelegramHtml(
+          t.student.telegramChatId,
+          `🤝 هم‌تمرینت <b>${escapeTelegramHtml(partner.student.name)}</b> بخش خودش را تحویل داد — نوبت توست!`
+        )
+      }
+    }
+    return
+  }
+  for (const t of tasks) {
+    if (!t.student.telegramChatId) continue
+    const partner = tasks.find((x) => x.id !== t.id)
+    if (!partner) continue
+    const mine = t.timeSpentMin
+    const theirs = partner.timeSpentMin
+    const timeLine =
+      mine && theirs
+        ? `\n⏱ زمان‌ها: تو ${faDigits(mine)} دقیقه — ${escapeTelegramHtml(partner.student.name)} ${faDigits(theirs)} دقیقه`
+        : ''
+    void sendTelegramHtml(
+      t.student.telegramChatId,
+      `🤝 <b>تمرین جفتی کامل شد!</b>\nتو و <b>${escapeTelegramHtml(partner.student.name)}</b> هر دو «${escapeTelegramHtml(t.title)}» را تحویل دادید ✅${timeLine}`
+    )
+  }
+}
+
+// ——— نشان‌ها (۴۵) ———
+
+/** محاسبهٔ نشان‌های تازه + پیام تبریک به شاگرد */
+export async function checkAndNotifyBadges(studentId: string): Promise<void> {
+  const student = await db.student.findUnique({ where: { id: studentId } })
+  if (!student) return
+  const tasks = await db.task.findMany({
+    where: { studentId, createdAt: { gte: new Date(Date.now() - 365 * 24 * 3600_000) } },
+    include: { submission: { select: { submittedAt: true, quality: true } } },
+  })
+  const { computeGamify } = await import('./gamify')
+  const stats = computeGamify(
+    tasks.map((t) => ({
+      status: t.status,
+      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
+      submission: t.submission ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality } : null,
+    }))
+  )
+  const earnedIds = stats.badges.filter((b) => b.earned).map((b) => b.id)
+  let prevIds: string[] = []
+  try {
+    prevIds = student.badges ? (JSON.parse(student.badges) as string[]) : []
+  } catch {
+    prevIds = []
+  }
+  const fresh = earnedIds.filter((id) => !prevIds.includes(id))
+  await db.student.update({ where: { id: studentId }, data: { badges: JSON.stringify(earnedIds) } }).catch(() => {})
+  if (fresh.length > 0 && student.telegramChatId) {
+    const all = stats.badges.filter((b) => fresh.includes(b.id))
+    void sendTelegramHtml(
+      student.telegramChatId,
+      [
+        '🏅 <b>نشان جدید گرفتی!</b>',
+        ...all.map((b) => `${b.icon} <b>${b.label}</b> — ${b.hint}`),
+        'آفرین! ادامه بده 🌟',
+      ].join('\n')
+    )
+    void logBotEvent({ kind: 'info', title: `نشان جدید: ${student.name} — ${all.map((b) => b.label).join('، ')}`, studentId })
+  }
+}
+// ——— پاسخ سریع استاد (۵۵) + گفتگوی پیوسته (۱۲) ———
+
+export async function handleReplyCallback(u: TelegramUpdate, targetChatId: string): Promise<void> {
+  const t = await getTelegram()
+  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
+    void answerCallback(u, '🔒 فقط استاد')
+    return
+  }
+  setConversation(u.chatId, 'teacher_reply', targetChatId)
+  // گیرندهٔ فعال استاد همین شاگرد می‌شود — پیام‌های بعدی بدون دکمه به او می‌رسد
+  const st = await db.student.findFirst({ where: { telegramChatId: targetChatId, archived: false }, select: { id: true, name: true } })
+  if (st) {
+    await setTeacherReplyTarget(st.id)
+    // دور ۳۵ — استاد گفتگو را باز کرد: نخوانده‌های این شاگرد دیده‌شده
+    await markStudentThreadRead(st.id)
+  }
+  const cur = await getTeacherReplyTarget()
+  await sendTelegramHtml(
+    u.chatId,
+    `✍️ متن پاسخ را بنویس — مستقیم به گفتگوی ${escapeTelegramHtml(st?.name || cur?.name || 'شاگرد')} می‌رود.\n<i>گفتگو باز می‌ماند — هر پیام بعدی‌ات هم به او می‌رسد.</i>`
+  )
+}
+
+export async function handleTeacherReplyText(u: TelegramUpdate, targetChatId: string): Promise<void> {
+  const t = await getTelegram()
+  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) return
+  const student = await db.student.findFirst({ where: { telegramChatId: targetChatId, archived: false } })
+  const name = student?.name || null
+  // ——— دور ۳۶: ریپلای بومی استاد ———
+  // استاد روی پیامِ فورواردشدهٔ شاگرد «Reply» زده: از روی message_id همان
+  // فوروارد، ChatMessage اصلی پیدا می‌شود و پیام استاد به آن وصل می‌گردد
+  // (replyToId)؛ در چت شاگرد هم با reply_parameters به همان پیام می‌چسبد.
+  let replyToId: string | null = null
+  let nativeReplyId: number | null = null
+  if (u.replyToMessageId) {
+    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
+    if (src && src.studentId === student?.id) {
+      replyToId = src.id
+      // در چت شاگرد، پیام استاد به نسخهٔ تحویل‌شدهٔ همان پیام می‌چسبد
+      const dst = await db.chatMessage.findUnique({ where: { id: src.id }, select: { tgMsgIdStudent: true } })
+      nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
+    }
+  }
+  const r = nativeReplyId
+    ? await sendTelegramHtmlWithReply(
+        targetChatId,
+        `💬 <b>پاسخ استاد${name ? ` به ${escapeTelegramHtml(name)}` : ''}:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
+        nativeReplyId,
+        [[{ text: '👁 خواندم', callbackData: 'chseen' }]]
+      )
+    : await sendTelegramHtml(
+        targetChatId,
+        `💬 <b>پاسخ استاد${name ? ` به ${escapeTelegramHtml(name)}` : ''}:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
+        // دور ۳۵ (چت v2) — شاگرد با «خواندم» رسید خواندن را برمی‌گرداند
+        { keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]] }
+      )
+  // دور ۳۵ (چت v2) — پاسخ استاد هم در تاریخچه ثبت می‌شود؛ و چون خودِ استاد
+  // این‌جا جواب داده، کل نخوانده‌های این شاگرد «دیده‌شده» علامت می‌خورد.
+  // دور ۳۶ — replyToId و tgMsgIdStudent (برای ریپلای بعدی شاگرد) هم می‌نشیند.
+  if (student) {
+    const rec = await recordChatMessage({
+      studentId: student.id, sender: 'teacher', body: u.text.slice(0, 1500), kind: 'text',
+      fromRole: 't', delivered: r.ok, replyToId,
+      tgMsgIdStudent: r.ok && r.messageId ? BigInt(r.messageId) : null,
+      isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
+    })
+    await markStudentThreadRead(student.id)
+    // دور ۳۷ — ویرایش پیام استاد: اطلاع ✏️ به شاگرد، نه پیام تازه
+    if (rec.ok && rec.edited) {
+      void sendTelegramHtml(
+        targetChatId,
+        `✏️ <i>استاد پیامش را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`
+      )
+      return
+    }
+  }
+  // گفتگو ادامه دارد (۱۲): مسلح‌ماندن + گیرندهٔ فعال
+  setConversation(u.chatId, 'teacher_reply', targetChatId)
+  if (student) await setTeacherReplyTarget(student.id)
+  await sendTelegramHtml(
+    u.chatId,
+    r.ok
+      ? `✅ رسید به ${escapeTelegramHtml(name || 'شاگرد')}\n<i>گفتگو باز است — همین‌طور بنویس؛ دکمه‌های زیر فقط برای تغییر/پایان.</i>`
+      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
+    {
+      keyboard: [
+        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
+        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
+      ],
+    }
+  )
+}
+
+/**
+ * دور ۳۶ — مسیر واحدِ پاسخ متنی استاد به یک شاگرد مشخص.
+ * replySrcId = ChatMessageای که استاد روی فورواردش ریپلای زده (اگر ریپلای بومی بود).
+ */
+async function handleTeacherReplyToStudent(
+  u: TelegramUpdate,
+  studentId: string,
+  studentName: string,
+  studentChatId: string,
+  replySrcId: string | null
+): Promise<void> {
+  // در چت شاگرد به نسخهٔ تحویل‌شدهٔ پیامِ مبنا می‌چسبد (ریپلای بومی)
+  let nativeReplyId: number | null = null
+  if (replySrcId) {
+    const dst = await db.chatMessage.findUnique({ where: { id: replySrcId }, select: { tgMsgIdStudent: true } })
+    nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
+  }
+  // دور ۳۷ — ثبت «قبل از» ارسال: chatMsgId همراه ارسال می‌رود؛ چه مستقیم
+  // بروند (مُهر خودکار در sendCoreInner) چه به صف (retry مُهر می‌زند).
+  // ترتیب معکوسِ قبلی باعث می‌شد تحویل از صف، بی‌نگاشت بماند.
+  const recPre = await recordChatMessage({
+    studentId, sender: 'teacher', body: u.text.slice(0, 1500), kind: 'text',
+    fromRole: 't', delivered: true, replyToId: replySrcId,
+    isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
+  })
+  if (recPre.ok && recPre.edited) {
+    if (u.text.trim()) {
+      void sendTelegramHtml(
+        studentChatId,
+        `✏️ <i>استاد پیامش را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`
+      )
+    }
+    return
+  }
+  const sendOpts = recPre.ok
+    ? {
+        keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]] as TgKeyboardButton[][],
+        replyToMessageId: nativeReplyId ?? undefined,
+        chatMsgId: recPre.id,
+      }
+    : undefined
+  const r = nativeReplyId
+    ? await sendTelegramHtmlWithReply(
+        studentChatId,
+        `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
+        nativeReplyId,
+        [[{ text: '👁 خواندم', callbackData: 'chseen' }]],
+        sendOpts?.chatMsgId
+      )
+    : await sendTelegramHtml(
+        studentChatId,
+        `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
+        sendOpts
+      )
+  // تحویلِ ناموفق که به صف هم نرفت → ردیف همان‌جا «تحویل‌نشده» می‌ماند
+  if (!r.ok && !r.queued && recPre.ok) {
+    void db.chatMessage.update({ where: { id: recPre.id }, data: { delivered: false } }).catch(() => {})
+  }
+  await markStudentThreadRead(studentId)
+  setConversation(u.chatId, 'teacher_reply', studentChatId)
+  await setTeacherReplyTarget(studentId)
+  await sendTeacherChatConfirm(u, studentName, r.ok)
+}
+
+/**
+ * پیام آزادِ استاد (۱۲): به گیرندهٔ فعال (آخرین شاگردِ در حال گفتگو) می‌رود.
+ * اگر گیرنده‌ای نیست — شاگرد وصل‌شده را با دکمه انتخاب می‌کند.
+ */
+export async function handleTeacherFreeText(u: TelegramUpdate): Promise<void> {
+  // ——— دور ۳۶: ریپلای بومی استاد بر گیرندهٔ فعال مقدم است ———
+  // استاد روی پیامِ فورواردشدهٔ شاگردِ الف ریپلای زده در حالی که گیرندهٔ
+  // فعال شاگردِ ب است؟ پیام به «الف» می‌رود — همان چیزی که کاربر تلگرام
+  // انتظار دارد. گفتگوی فعال هم به الف سوییچ می‌شود.
+  if (u.replyToMessageId) {
+    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
+    if (src) {
+      const st = await db.student.findUnique({ where: { id: src.studentId }, select: { id: true, name: true, telegramChatId: true } })
+      if (st?.telegramChatId) {
+        await handleTeacherReplyToStudent(u, st.id, st.name, st.telegramChatId, src.id)
+        return
+      }
+    }
+  }
+  const target = await getTeacherReplyTarget()
+  if (target) {
+    await handleTeacherReplyToStudent(u, target.studentId, target.name, target.chatId, null)
+    return
+  }
+  // هنوز گیرنده‌ای نیست — شاگردهای وصل‌شده را دکمه‌ای پیشنهاد بده
+  const students = await db.student.findMany({
+    where: { archived: false, telegramChatId: { not: null } },
+    orderBy: { name: 'asc' },
+    take: 8,
+    select: { id: true, name: true },
+  })
+  const last = strangerRepliedAt.get(u.chatId) || 0
+  const hint =
+    Date.now() - last > STRANGER_REPLY_COOLDOWN_MS
+      ? 'استاد جان 👋 برای گفتگو با شاگرد، اول گیرنده را انتخاب کن — بعدش پیامت مستقیم به او می‌رود.\n'
+      : ''
+  if (strangerRepliedAt.size > 200) sweepStrangerMaps()
+  if (students.length === 0) {
+    await sendTelegramHtml(
+      u.chatId,
+      `${hint}هنوز شاگردی تلگرامش را وصل نکرده — از «➕ شاگرد جدید» لینک اتصال را برایش بفرست.`,
+      { keyboard: teacherMenuButtons() }
+    )
+    if (hint) strangerRepliedAt.set(u.chatId, Date.now())
+    return
+  }
+  const rows: TgKeyboardButton[][] = []
+  for (let i = 0; i < students.length; i += 2) {
+    rows.push(
+      students.slice(i, i + 2).map((s) => ({
+        text: s.name.length > 22 ? s.name.slice(0, 21) + '…' : s.name,
+        callbackData: `v6:msgto:${s.id}`,
+      }))
+    )
+  }
+  rows.push([{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }])
+  await sendTelegramHtml(
+    u.chatId,
+    `${hint}<b>این پیام برای کدام شاگرد برود؟</b>\n<i>بعد از انتخاب، پیامت را دوباره بفرست — از آن به بعد گفتگو باز می‌ماند.</i>`,
+    { keyboard: rows }
+  )
+  if (hint) strangerRepliedAt.set(u.chatId, Date.now())
+}
+
+async function sendTeacherChatConfirm(u: TelegramUpdate, name: string, delivered: boolean): Promise<void> {
+  await sendTelegramHtml(
+    u.chatId,
+    delivered
+      ? `✅ رسید به ${escapeTelegramHtml(name)}\n<i>گفتگو باز است — همین‌طور بنویس؛ دکمه‌های زیر برای تغییر/پایان.</i>`
+      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
+    {
+      keyboard: [
+        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
+        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
+      ],
+    }
+  )
+}
diff --git a/src/lib/telegram.ts b/src/lib/telegram.ts
index 132d7a9..5d348ae 100755
--- a/src/lib/telegram.ts
+++ b/src/lib/telegram.ts
@@ -61,6 +61,42 @@ import {
 } from './telegram-core'
 export * from './telegram-core'
 
+// ——— دور ۶۰ / فاز ۴: فاسادِ لایهٔ گفتگو/رسانه/تحویل ———
+import {
+  CONV_CANCEL_RE,
+  STRANGER_REPLY_COOLDOWN_MS,
+  chatAuthorized,
+  dropConversation,
+  handleCancelCommand,
+  handleChatInbox,
+  handleChatOpen,
+  handleIncomingMedia,
+  handleQuickReply,
+  handleReplyCallback,
+  handleTasksCommand,
+  handleTeacherFreeText,
+  handleTeacherReplyText,
+  handleSubmitText,
+  clearTeacherReplyTarget,
+  getTeacherReplyTarget,
+  setTeacherReplyTarget,
+  submissionGate,
+  hhmm,
+  isChatAllowedForStudent,
+  isSpammingChat,
+  notifyTeacher,
+  processSubmissionMedia,
+  replyStrangerGate,
+  sendFreeMediaToTeacher,
+  setConversation,
+  strangerRepliedAt,
+  takeConversation,
+  takePendingMedia,
+  taskPickerKeyboard,
+  whoIsChat,
+} from './telegram-chat'
+export * from './telegram-chat'
+
 
 /** دور ۳۶ — پلِ update_id ↔ ChatMessage.id: پیام شاگرد ثبت شد و فورواردش
  *  به استاد رسید؛ message_id همان فوروارد روی ردیف مهر می‌خورد تا ریپلایِ
@@ -75,10 +111,6 @@ const PENDING_STAMP_MAX = 200
 // ——— لایهٔ ۳: پردازش آپدیت (مشترک Poll و Webhook) ———
 
 
-/** جلوگیری از اسپمِ پاسخ خودکار: هر گفتگو در ۲۴ ساعت یک بار راهنما می‌گیرد */
-const strangerRepliedAt = new Map<string, number>()
-const STRANGER_REPLY_COOLDOWN_MS = 24 * 3600 * 1000
-
 /**
  * آپدیت خام تلگرام → شکل داخلی برنامه (null = قابل پردازش نیست)
  * هم «message» و هم «callback_query» (دکمهٔ شیشه‌ای) را می‌فهمد.
@@ -284,175 +316,6 @@ export async function mirrorToLogChannel(u: TelegramUpdate): Promise<void> {
 }
 const logChannelWarnAt = new Map<string, number>()
 
-/** گیرندهٔ پیوستهٔ پیام‌های آزاد استاد — آخرین شاگردِ در حال گفتگو (Setting پایدار) */
-export async function getTeacherReplyTarget(): Promise<{ studentId: string; name: string; chatId: string } | null> {
-  const id = (await getSetting<string>('teacherReplyTarget')) || null
-  if (!id) return null
-  const s = await db.student.findFirst({
-    where: { id, archived: false },
-    select: { id: true, name: true, telegramChatId: true },
-  })
-  if (!s?.telegramChatId) return null
-  return { studentId: s.id, name: s.name, chatId: s.telegramChatId }
-}
-
-export async function setTeacherReplyTarget(studentId: string): Promise<void> {
-  await setSetting('teacherReplyTarget', studentId)
-}
-
-export async function clearTeacherReplyTarget(): Promise<void> {
-  await setSetting('teacherReplyTarget', null)
-}
-
-
-/** چه کسی پشت این chatId است؟ (شاگردِ وصل‌شده یا والدِ فرزندان) */
-async function whoIsChat(chatId: string): Promise<
-  | { role: 'student'; id: string; name: string }
-  | { role: 'parent'; kids: { name: string; id: string }[] }
-  | null
-> {
-  const student = await db.student.findFirst({
-    where: { telegramChatId: chatId, archived: false },
-    select: { id: true, name: true },
-  })
-  if (student) return { role: 'student', id: student.id, name: student.name }
-  const kids = await db.student.findMany({
-    where: { parentChatId: chatId, archived: false },
-    select: { id: true, name: true },
-  })
-  if (kids.length > 0) return { role: 'parent', kids }
-  return null
-}
-
-/** این گفتگو عضو کلاس است؟ (شاگردِ ثبت‌شده، والد، خودِ استاد یا چنل کلاس) */
-async function chatAuthorized(chatId: string): Promise<boolean> {
-  // دور ۵۴ — مالکِ کد-قفل همیشه عضو کلاس است؛ حتی وقتی ردیف تنظیمات تلگرام
-  // هنوز ساخته نشده باشد (گیت غریبه نباید استاد را بپندارد).
-  if (isOwnerChat(chatId)) return true
-  const t = await getTelegram()
-  if (t?.teacherChatId && chatId === t.teacherChatId) return true
-  if (t?.channelChatId && chatId === t.channelChatId) return true
-  return Boolean(await whoIsChat(chatId))
-}
-
-/** دفترچهٔ غریبه‌ها: هر گفتگو حداکثر یک رویداد در ۲۴ ساعت (۸۵) */
-const strangerLoggedAt = new Map<string, number>()
-
-/** هرس دفترچه‌های کوچک غریبه‌ها (نسخهٔ ۲۷): این نقشه‌ها برای همیشه رشد می‌کردند
- *  — حالا وقتی بزرگ شدند، مدخل‌های قدیمی‌تر از ۲۴ ساعت دور ریخته می‌شوند. */
-function sweepStrangerMaps(): void {
-  const cutoff = Date.now() - 24 * 3600_000
-  for (const [k, v] of strangerLoggedAt) if (v < cutoff) strangerLoggedAt.delete(k)
-  for (const [k, v] of strangerRepliedAt) if (v < cutoff) strangerRepliedAt.delete(k)
-}
-
-/** پیامِ «درِ بسته» برای غریبه‌ها — ربات فقط برای شاگردهای ثبت‌شدهٔ کلاس فعال است. */
-async function replyStrangerGate(u: TelegramUpdate): Promise<void> {
-  if (strangerLoggedAt.size > 200 || strangerRepliedAt.size > 200) sweepStrangerMaps()
-  // ثبت پایدار در پنل استاد (۸۵): آیدی + نام + متن کوتاه
-  const lastLog = strangerLoggedAt.get(u.chatId) || 0
-  if (Date.now() - lastLog > 24 * 3600_000) {
-    strangerLoggedAt.set(u.chatId, Date.now())
-    void logBotEvent({
-      kind: 'stranger',
-      title: `پیام غریبه: ${maskPhones(u.chatName || '')}`,
-      chatId: u.chatId,
-      // مرحلهٔ ۱۵ ممیزی — محتوای خصوصیِ غریبه ذخیره نمی‌شود؛ فقط نوع/طول
-      detail: (u.text || u.media) ? `[${u.media?.kind || 'متن'} — ${u.text.length} نویسه]` : null,
-    })
-  }
-  const last = strangerRepliedAt.get(u.chatId) || 0
-  if (Date.now() - last <= STRANGER_REPLY_COOLDOWN_MS) return
-  strangerRepliedAt.set(u.chatId, Date.now())
-  const teacherName = await getTeacherName()
-  try {
-    await sendTelegramHtml(
-      u.chatId,
-      [
-        `🔒 این ربات فقط برای شاگردهای کلاسِ اسپانیاییِ ${escapeTelegramHtml(teacherName)} فعال است.`,
-        '',
-        'اگر شاگرد این کلاسی، آیدی عددی‌ات را برای استاد بفرست تا فعال شوی:',
-        `<code>${escapeTelegramHtml(u.chatId)}</code>`,
-        '👆 روی عدد بزن تا کپی شود.',
-      ].join('\n')
-    )
-  } catch { /* بی‌صدا */ }
-}
-
-/** آیا این گفتگو خودِ شاگرد یا والدِ اوست؟ — امنیتِ کارت‌های تعاملی (تایید وقت/زمان تکلیف) */
-async function isChatAllowedForStudent(
-  chatId: string,
-  student: { id: string; telegramChatId: string | null }
-): Promise<boolean> {
-  if (student.telegramChatId && chatId === student.telegramChatId) return true
-  const kid = await db.student.findFirst({
-    where: { id: student.id, parentChatId: chatId, archived: false },
-    select: { id: true },
-  })
-  return Boolean(kid)
-}
-
-/** تکالیف بازِ یک شاگرد — خط‌های آماده برای پیام /tareas */
-async function studentTaskLines(studentId: string, studentName: string): Promise<string[]> {
-  const tasks = await db.task.findMany({
-    where: { studentId, status: { in: ['pending', 'submitted'] } },
-    orderBy: { dueDate: 'asc' },
-    take: 12,
-    select: { title: true, status: true, dueDate: true },
-  })
-  if (tasks.length === 0) return [`${studentName} — چیزی باز نیست! 🎉 همهٔ تکالیف تحویل شده.`]
-  return tasks.map((t) => {
-    const badge = t.status === 'submitted' ? ' (تحویل داده — منتظر بررسی)' : ''
-    const due = t.dueDate ? ` — مهلت: ${formatJalali(t.dueDate)}` : ''
-    return `• ${escapeTelegramHtml(t.title)}${badge}${due}`
-  })
-}
-
-/** دستور /tareas — تکالیف بازِ خود شاگرد یا فرزندانِ والد (با دکمهٔ جزئیات هر تکلیف) */
-async function handleTasksCommand(u: TelegramUpdate): Promise<void> {
-  const who = await whoIsChat(u.chatId)
-  if (!who) {
-    // اینجا فقط استاد/چنل می‌رسد — غریبه‌ها در گیتِ ورود جواب گرفته‌اند
-    await deliverPanel(u, 'این بخش برای شاگردها و والدینِ کلاس است 🙏')
-    return
-  }
-  if (who.role === 'student') {
-    const lines = await studentTaskLines(who.id, who.name)
-    const keyboard = await taskPickerKeyboard(who.id)
-    await deliverPanel(u, `<b>📚 تکالیف بازِ ${escapeTelegramHtml(who.name)}</b>\n\n${lines.join('\n')}`, keyboard || undefined)
-    return
-  }
-  // والد — تکالیف همهٔ فرزندان
-  const blocks: string[] = []
-  for (const kid of who.kids) {
-    const lines = await studentTaskLines(kid.id, kid.name)
-    blocks.push(`<b>📚 ${escapeTelegramHtml(kid.name)}</b>\n${lines.join('\n')}`)
-  }
-  await deliverPanel(u, blocks.join('\n\n'))
-}
-
-/** دکمه‌های انتخاب تکلیف باز (برای جزئیات/چک‌لیست/تحویل) — ۱۴/۱۳ */
-async function taskPickerKeyboard(studentId: string, onlyPending = false): Promise<TgKeyboardButton[][] | null> {
-  const tasks = await db.task.findMany({
-    where: { studentId, status: onlyPending ? 'pending' : { in: ['pending', 'submitted'] } },
-    orderBy: { dueDate: 'asc' },
-    take: 8,
-    select: { id: true, title: true },
-  })
-  if (tasks.length === 0) return null
-  const rows: TgKeyboardButton[][] = []
-  for (let i = 0; i < tasks.length; i += 2) {
-    rows.push(
-      tasks.slice(i, i + 2).map((t) => ({
-        text: t.title.length > 28 ? t.title.slice(0, 27) + '…' : t.title,
-        callbackData: `tk:${t.id}`,
-      }))
-    )
-  }
-  // بازگشت استاندارد (نسخهٔ ۲۶): یک دکمهٔ بازگشت به «تکالیف»
-  rows.push([{ text: '🔙 بازگشت', callbackData: 'mn:tasks' }, { text: '🏠 خانه', callbackData: 'mn:home' }])
-  return rows
-}
 
 /** آیدی عددی — لمس‌برای‌کپی (از دکمهٔ 🪪 یا متن) */
 async function handleMyIdCommand(u: TelegramUpdate): Promise<void> {
@@ -1834,29 +1697,6 @@ export async function removeWebhook(): Promise<{ ok: boolean; description?: stri
 
 // ——— پیام‌های آماده ———
 
-export function buildSubmissionTelegramText(studentName: string, taskTitle: string): string {
-  return `📥 تحویل تکلیف\n${studentName} — «${taskTitle}»\n${formatJalali(new Date())}`
-}
-
-export function buildCheckedTelegramText(
-  studentName: string,
-  taskTitle: string,
-  quality: number | null,
-  feedback: string | null
-): string {
-  const lines = [`✅ تکلیفت بررسی شد`, `«${taskTitle}»`]
-  if (quality) lines.push(`نمره: ${faDigits(quality)}/۵`)
-  if (feedback) lines.push(`بازخورد استاد: ${feedback}`)
-  return lines.join('\n')
-}
-
-export function buildReminderTelegramText(
-  studentName: string,
-  taskTitle: string,
-  dueDate: Date
-): string {
-  return `⏰ یادآوری تکلیف\nسلام ${studentName}، تکلیف «${taskTitle}» هنوز تحویل نشده.\nمهلت: ${formatJalali(dueDate)}`
-}
 
 // ————————————————————————————————————————————————
 //  نسخهٔ ۳ — جریان‌های تعاملی ربات
@@ -1870,35 +1710,6 @@ export function buildReminderTelegramText(
 //   • Poll سریع (getUpdates بلندِ ۲۰ ثانیه‌ای) — پاسخ تقریباً آنی بدون وب‌هوک
 // ————————————————————————————————————————————————
 
-/** ساعت و دقیقه به فارسی — برای کارت‌های کلاس */
-function hhmm(d: Date): string {
-  const p = tehranParts(d)
-  return `${faDigits(String(p.h).padStart(2, '0'))}:${faDigits(String(p.min).padStart(2, '0'))}`
-}
-
-/** اعلان به گفتگوی استاد (اگر وصل باشد) — بی‌صدا اگر وصل نیست.
- * نسخهٔ ۳۲ — ماتریس اعلان استاد: هر رویداد جداگانه روشن/خاموش می‌شود
- * (Setting teacherNotifs)؛ کلیدهای قدیمیِ سراسری (notifySubmissions/notifyChecks)
- * همچنان محترم‌اند (AND روی هر دو). event نده = همیشه بفرست (سیستمی/بحرانی). */
-export async function notifyTeacher(
-  html: string,
-  opts?: { event?: TeacherNotifKey; silent?: boolean }
-): Promise<boolean> {
-  try {
-    const t = await getTelegram()
-    if (!t?.botToken || !t.teacherChatId) return false
-    if (opts?.event) {
-      if (!(await teacherNotifOn(opts.event))) return false
-      // سازگاری با کلیدهای سراسری قدیمی
-      if (opts.event === 'submissions' && t.notifySubmissions === false) return false
-      if (opts.event === 'checks' && t.notifyChecks === false) return false
-    }
-    const r = await sendTelegramHtml(t.teacherChatId, html, { silent: opts?.silent })
-    return r.ok
-  } catch {
-    return false
-  }
-}
 
 // ——— تایید وقت کلاس ———
 
@@ -2539,95 +2350,6 @@ export function parseMinutesInput(raw: string): number | null {
   return null
 }
 
-// ——— گفتگوهای باز (منتظر پاسخ متنی) ———
-
-interface TgConversation {
-  kind:
-    | 'task_time' // عدد دقیقهٔ تمرین
-    | 'session_time' // فاز ۲ (دور ۵۷) — عدد دقیقهٔ تمرینِ پس از کلاس (جلسه)
-    | 'session_propose' // پیشنهاد زمان کلاس
-    | 'task_ext' // تعداد روز تمدید مهلت (۱۷)
-    | 'session_absence' // دلیل غیبت (۲۷)
-    | 'submit' // تحویل تکلیف: متن/فایل (۱۳)
-    | 'teacher_reply' // متن پاسخ استاد به شاگرد (۵۵)
-    | 'pin_check' // رمز دستور حساس (۸۹)
-    | 'session_feedback' // نظر کوتاه پایان جلسه (۳۱)
-    | 'course_survey' // نظر متنی نظرسنجی ثبت‌نام دوره (دور ۴۱)
-    | 'student_note' // نکتهٔ تازهٔ شاگرد (فاز پنل‌ها — دکمهٔ «➕ نکتهٔ تازه»)
-    | 'ticket' // متن تیکت شاگرد (۳۲)
-    | 'ticket_reply' // پاسخ استاد به تیکت (۳۲)
-  refId: string
-  at: number
-}
-const conversations = new Map<string, TgConversation>()
-const CONVERSATION_TTL_MS = 10 * 60_000
-
-/** گفتگوی باز را مسلح کن (نسخهٔ ۳۲: صادرشده برای ماژول‌های جریان مثل تیکت) */
-export function setConversation(chatId: string, kind: TgConversation['kind'], refId: string): void {
-  conversations.set(chatId, { kind, refId, at: Date.now() })
-  if (conversations.size > 200) {
-    const cutoff = Date.now() - CONVERSATION_TTL_MS
-    for (const [k, v] of conversations) {
-      if (v.at < cutoff) conversations.delete(k)
-    }
-  }
-}
-
-function takeConversation(chatId: string): TgConversation | null {
-  const c = conversations.get(chatId)
-  if (!c) return null
-  // گفتگوی استاد↔شاگرد (۱۲) پس از هر پیام دوباره مسلح می‌شود — TTL بلند، بدون حذف
-  if (c.kind !== 'teacher_reply') conversations.delete(chatId)
-  if (Date.now() - c.at > (c.kind === 'teacher_reply' ? 12 * 3600_000 : CONVERSATION_TTL_MS)) {
-    conversations.delete(chatId)
-    return null
-  }
-  return c
-}
-
-/** نگاه‌کردن بدون حذف — برای رسانه‌ای که در جریان تحویل می‌رسد (۱۳) */
-function peekConversation(chatId: string): TgConversation | null {
-  const c = conversations.get(chatId)
-  if (!c) return null
-  if (Date.now() - c.at > CONVERSATION_TTL_MS) {
-    conversations.delete(chatId)
-    return null
-  }
-  return c
-}
-
-export function dropConversation(chatId: string): void {
-  conversations.delete(chatId)
-}
-
-/** دور ۳۱ — کلیدواژه‌های خروج از جریان نیمه‌کاره (متن آزاد، بدون اسلش) */
-export const CONV_CANCEL_RE = /^(?:لغو|بی‌خیال|بیخیال|انصراف|کنسل|cancel)$/iu
-
-/**
- * دور ۳۱ — /cancel: دکمهٔ قرمزِ همه‌جا. هر جریان نیمه‌کاره‌ای که در هر یک از
- * سه موتور گفتگو (هسته، v5، v6) باز باشد بسته می‌شود و کاربر با اطمینان به
- * منو برمی‌گردد — پیش از این، تنها راه فرار از «بنویس…» دکمهٔ پنل یا ماندن
- * در فلوی نیمه‌کاره تا ۱۰ دقیقه (TTL) بود.
- */
-async function handleCancelCommand(u: TelegramUpdate): Promise<void> {
-  dropConversation(u.chatId)
-  try {
-    const v5 = await import('./telegram-v5')
-    v5.cancelV5Flow(u.chatId)
-  } catch { /* ماژول اختیاری است */ }
-  try {
-    const v6 = await import('./telegram-v6')
-    v6.cancelV6Flow(u.chatId)
-  } catch { /* ماژول اختیاری است */ }
-  await sendTelegramHtml(
-    u.chatId,
-    [
-      '✅ هر کاری در جریان بود لغو شد.',
-      'از 🏠 خانه یا دکمه‌های زیر ادامه بده.',
-    ].join('\n'),
-    { keyboard: await menuKeyboardFor(u.chatId) }
-  )
-}
 
 // ——— دستور /clase — کلاس بعدی + تایید ———
 
@@ -2791,809 +2513,6 @@ async function fetchUpdatesLongPoll(): Promise<TelegramUpdate[]> {
 
 // ——— ضد-اسپم (۹۰): سقف پیام‌های آزاد هر گفتگو در ساعت ———
 
-const spamTimestamps = new Map<string, number[]>()
-const SPAM_HOURLY_LIMIT = 6
-
-function isSpammingChat(chatId: string): boolean {
-  const now = Date.now()
-  const list = (spamTimestamps.get(chatId) || []).filter((t) => now - t < 3600_000)
-  list.push(now)
-  spamTimestamps.set(chatId, list)
-  if (spamTimestamps.size > 500) {
-    for (const [k, v] of spamTimestamps) {
-      if (v.every((t) => now - t > 3600_000)) spamTimestamps.delete(k)
-    }
-  }
-  return list.length > SPAM_HOURLY_LIMIT
-}
-
-// ——— رسانهٔ در انتظارِ انتخاب تکلیف (۱۳) ———
-
-interface PendingMedia {
-  fileId: string
-  kind: NonNullable<TelegramUpdate['media']>['kind']
-  fileName?: string
-  mime?: string
-  at: number
-}
-const pendingMedia = new Map<string, PendingMedia>()
-const PENDING_MEDIA_TTL_MS = 10 * 60_000
-
-function storePendingMedia(chatId: string, m: NonNullable<TelegramUpdate['media']>): void {
-  pendingMedia.set(chatId, { ...m, at: Date.now() })
-  if (pendingMedia.size > 200) {
-    for (const [k, v] of pendingMedia) {
-      if (Date.now() - v.at > PENDING_MEDIA_TTL_MS) pendingMedia.delete(k)
-    }
-  }
-}
-
-function takePendingMedia(chatId: string): PendingMedia | null {
-  const p = pendingMedia.get(chatId)
-  if (!p) return null
-  pendingMedia.delete(chatId)
-  if (Date.now() - p.at > PENDING_MEDIA_TTL_MS) return null
-  return p
-}
-
-// ————————— دور ۳۵ (چت v2): اینباکس گفتگوها، بازکردن گفتگو، پاسخ سریع —————————
-
-/** پیام‌های آزاد استاد چطور شمول خوانده‌شدن بگیرند؟ دکمهٔ chseen زیر پیام‌های
- *  استاد به شاگرد می‌رسد؛ اینجا فقط مهر می‌زنیم — بدون پیام اضافه. */
-
-/** اینباکس استاد — آخرین گفتگوی هر شاگرد + نخوانده‌ها (دور ۳۵) */
-async function handleChatInbox(u: TelegramUpdate): Promise<void> {
-  const { teacherInbox } = await import('./chat-store')
-  const items = await teacherInbox()
-  if (items.length === 0) {
-    await deliverPanel(u, 'هنوز گفتگویی ثبت نشده — وقتی شاگردی پیام بدهد اینجا می‌آید. 💬')
-    return
-  }
-  const totalUnread = items.reduce((a, b) => a + b.unread, 0)
-  const lines: string[] = [
-    totalUnread > 0
-      ? `💬 <b>گفتگوها</b> — ${faDigits(totalUnread)} پیام نخوانده در ${faDigits(items.filter((x) => x.unread > 0).length)} گفتگو 🟡`
-      : '💬 <b>گفتگوها</b> — همه خوانده شده ✅',
-  ]
-  const rows: TgKeyboardButton[][] = []
-  for (let i = 0; i < items.length && i < 12; i++) {
-    const it = items[i]
-    const unseen = it.unread > 0 ? ` <b>(${faDigits(it.unread)} نخوانده)</b>` : ''
-    lines.push(
-      `${it.unread > 0 ? '🟡' : '⚪️'} <b>${escapeTelegramHtml(it.name)}</b>${unseen}\n` +
-      `    ${escapeTelegramHtml(inboxPreview(it.lastBody, it.lastKind))} — <i>${formatJalaliWithWeekday(it.lastAt)}</i>`
-    )
-    rows.push([{ text: `${it.unread > 0 ? '🟡' : '💬'} ${it.name.slice(0, 24)}${it.unread > 0 ? ` (${faDigits(it.unread)})` : ''}`, callbackData: `chopen:${it.studentId}` }])
-  }
-  if (items.length > 12) lines.push(`… و ${faDigits(items.length - 12)} گفتگوی دیگر`)
-  await deliverPanel(u, lines.join('\n'), [...rows, [{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }]])
-}
-
-/** بازکردن گفتگوی یک شاگرد: تاریخچهٔ اخیر + گیرندهٔ فعال می‌شود + نخوانده‌ها خوانده */
-async function handleChatOpen(u: TelegramUpdate, studentId: string): Promise<void> {
-  const { chatHistory } = await import('./chat-store')
-  const st = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, telegramChatId: true } })
-  if (!st) {
-    await deliverPanel(u, 'این شاگرد پیدا نشد.')
-    return
-  }
-  await markStudentThreadRead(st.id)
-  const hist = await chatHistory(st.id, 12)
-  const lines = [`💬 <b>گفتگو با ${escapeTelegramHtml(st.name)}</b> — آخرین پیام‌ها:`]
-  if (hist.length === 0) {
-    lines.push('هنوز پیامی ردوبدل نشده.')
-  } else {
-    for (const m of hist) {
-      const who = m.sender === 'teacher' ? '👤 استاد' : `🧑‍🎓 ${escapeTelegramHtml(st.name)}`
-      const body = m.kind === 'text' ? escapeTelegramHtml(m.body.slice(0, 160) || '…') : `[${inboxPreview(m.body, m.kind)}]`
-      // دور ۳۶ — زمینهٔ ریپلای در تاریخچه
-      const rctx = m.replyTo
-        ? `↩️ <i>در جواب ${m.replyTo.sender === 'teacher' ? 'پیام استاد' : 'پیام خودش'}${m.replyTo.kind === 'text' && m.replyTo.body ? `: ${escapeTelegramHtml(m.replyTo.body.slice(0, 40))}${m.replyTo.body.length > 40 ? '…' : ''}` : ''}</i> `
-        : ''
-      lines.push(`${who}: ${rctx}${body}`)
-    }
-  }
-  // گفتگوی فعال همین شاگرد می‌شود (اگر تلگرامش وصل است)
-  if (st.telegramChatId) {
-    setConversation(u.chatId, 'teacher_reply', st.telegramChatId)
-    await setTeacherReplyTarget(st.id)
-    lines.push('\n<i>گفتگو باز شد — هر چه بنویسی/بفرستی مستقیم به او می‌رود.</i>')
-  } else {
-    lines.push('\n⚠️ تلگرام این شاگرد وصل نیست — پاسخ فقط در تاریخچه ثبت می‌شود.')
-  }
-  await deliverPanel(
-    u,
-    lines.join('\n'),
-    [
-      ...quickReplyRows(studentId),
-      [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
-      [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
-    ]
-  )
-}
-
-/** ارسال پاسخ سریع — همان مسیر ثبت/رسیدِ پیام متنی استاد */
-async function handleQuickReply(u: TelegramUpdate, studentId: string, idx: number): Promise<void> {
-  const text = QUICK_REPLIES[idx] ?? QUICK_REPLIES[0]
-  const st = await db.student.findUnique({ where: { id: studentId }, select: { id: true, name: true, telegramChatId: true } })
-  if (!st) {
-    await deliverPanel(u, 'شاگرد پیدا نشد.')
-    return
-  }
-  let delivered = false
-  if (st.telegramChatId) {
-    const r = await sendTelegramHtml(st.telegramChatId, `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(text)}`, {
-      keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]],
-    })
-    delivered = r.ok
-  }
-  await recordChatMessage({ studentId: st.id, sender: 'teacher', body: text, kind: 'text', fromRole: 't', delivered })
-  await markStudentThreadRead(st.id)
-  if (st.telegramChatId) {
-    setConversation(u.chatId, 'teacher_reply', st.telegramChatId)
-    await setTeacherReplyTarget(st.id)
-  }
-  await deliverPanel(
-    u,
-    delivered
-      ? `✅ رسید به ${escapeTelegramHtml(st.name)}\n<i>گفتگو باز است — ادامه بده.</i>`
-      : 'ارسال نشد 🙈 تلگرام این شاگرد وصل نیست یا بلاک کرده.',
-    [
-      ...quickReplyRows(studentId),
-      [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
-      [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
-    ]
-  )
-}
-
-/**
- * دور ۳۵ (چت v2) — رسانهٔ استاد در گفتگوی فعال: فورواردِ عینی به چت شاگرد.
- * قبلاً استاد اصلاً نمی‌توانست عکس/ویس بفرستد («از پنل مدیریت» می‌گرفت) و
- * توضیحِ صوتی/تصویری — مهم‌ترین ابزار معلم زبان — در گفتگو غایب بود.
- * ترتیب: فوروارد تلگرامی (ارزان و بی‌افت کیفیت) → بازارسال بافر → خطای روشن.
- */
-async function handleTeacherChatMedia(u: TelegramUpdate): Promise<void> {
-  // دور ۳۶ — ریپلای بومی استاد بر گیرندهٔ فعال مقدم است (مثل متن)
-  let target = await getTeacherReplyTarget()
-  let replyToId: string | null = null
-  if (u.replyToMessageId) {
-    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
-    if (src) {
-      const st = await db.student.findUnique({ where: { id: src.studentId }, select: { id: true, name: true, telegramChatId: true } })
-      if (st?.telegramChatId) {
-        target = { studentId: st.id, name: st.name, chatId: st.telegramChatId }
-        replyToId = src.id
-      }
-    }
-  }
-  const media = u.media
-  if (!target) {
-    await sendTelegramHtml(
-      u.chatId,
-      'برای فرستادن فایل، اول گیرنده را انتخاب کن — از «💬 گفتگوها» یا بنویسش تا شاگردها بیایند.',
-      { keyboard: teacherMenuButtons() }
-    )
-    return
-  }
-  if (!media) {
-    await sendTelegramHtml(u.chatId, 'فایلی پیدا نشد — دوباره بفرستش.')
-    return
-  }
-  // پیام مبنا برای ریپلایِ بومی در چت شاگرد
-  let nativeReplyId: number | null = null
-  if (replyToId) {
-    const dst = await db.chatMessage.findUnique({ where: { id: replyToId }, select: { tgMsgIdStudent: true } })
-    nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
-  }
-  const kindFa: Record<string, string> = {
-    photo: '📷 عکس', voice: '🎙 ویس', audio: '🎵 صدا', video: '🎬 ویدیو',
-    document: '📎 فایل', animation: '🎞 گیف', sticker: '🖼 استیکر', video_note: '🎥 ویدیو-پیام',
-  }
-  let delivered = false
-  let sentMsgId: number | undefined
-  // دور ۳۸ — آلبوم استاد: «یک» ردیف چت برای کل آلبوم + فوروارد ترتیبی همهٔ
-  // اعضا (تلگرام فوروارد پیام‌های هم‌گروه را آلبوم بازسازی می‌کند). ثبت قبل
-  // از ارسال تا مُهرِ همهٔ اعضا روی همین ردیف بنشیند و ویرایش کپشن هم همین‌جا.
-  const album = u.albumMedia && u.albumMedia.length > 1 ? u.albumMedia : null
-  const albumRec = album
-    ? await recordChatMessage({
-        studentId: target.studentId, sender: 'teacher',
-        body: u.text.slice(0, 1000), kind: media.kind,
-        fileId: media.fileId, fileName: media.fileName ?? null, mime: media.mime ?? null,
-        fromRole: 't', delivered: true, replyToId,
-        isEdit: u.isEdit, srcMsgId: u.albumCaptionMsgId != null ? BigInt(u.albumCaptionMsgId) : null, srcChatId: u.chatId,
-      })
-    : null
-  if (albumRec && albumRec.ok && albumRec.edited) {
-    void sendTelegramHtml(target.chatId, `✏️ <i>استاد کپشن آلبوم را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`)
-    return
-  }
-  if (album && !nativeReplyId) {
-    let fwdOk = 0
-    const sentIds: number[] = []
-    for (const member of album) {
-      const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: target.chatId, from_chat_id: u.chatId, message_id: member.messageId })
-      if (fr.ok && fr.result?.message_id) {
-        fwdOk++
-        sentIds.push(fr.result.message_id)
-      }
-    }
-    delivered = fwdOk === album.length
-    sentMsgId = sentIds[0]
-    // مُهر همهٔ اعضا روی همان ردیفِ واحد آلبوم
-    if (fwdOk && albumRec?.ok) for (const mid of sentIds) void stampChatMsgTgId(albumRec.id, 'student', mid)
-  } else if (u.messageId && !nativeReplyId) {
-    const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: target.chatId, from_chat_id: u.chatId, message_id: u.messageId })
-    delivered = fr.ok
-    sentMsgId = fr.ok ? fr.result?.message_id : undefined
-  }
-  // ۲) بازارسال بافر (فوروارد شکست خورد یا ریپلای بومی لازم است)
-  if (!delivered) {
-    const buffer = await downloadTelegramFile(media.fileId)
-    if (buffer) {
-      const fileName = media.fileName || `file-${Date.now()}`
-      const r = await sendTelegramFile(target.chatId, buffer, fileName, media.mime || 'application/octet-stream', {
-        caption: u.text ? `💬 پیام استاد: ${u.text.slice(0, 200)}` : undefined,
-        replyToMessageId: nativeReplyId ?? undefined,
-      })
-      delivered = r.ok
-      sentMsgId = r.messageId
-    }
-  }
-  // ۳) فورواردِ موفقِ بدون ریپلای که ریپلای لازم داشت → متن زمینه می‌چسبد
-  if (delivered && nativeReplyId && sentMsgId == null) {
-    void sendTelegramHtmlWithReply(
-      target.chatId,
-      `↩️ <i>در جواب پیام شما</i>\n${escapeTelegramHtml(u.text.slice(0, 300)) || '📎 فایل'}`,
-      nativeReplyId
-    )
-  }
-  // ثبت در تاریخچهٔ گفتگو (چت v2) + خواندن نخوانده‌ها + نگاشت دو طرف (دور ۳۶)
-  // دور ۳۸ — آلبوم همین‌جا بالاتر ثبت شده (یک ردیف برای کل آلبوم)؛ دوباره ثبت نمی‌شود
-  if (!albumRec) {
-    await recordChatMessage({
-      studentId: target.studentId, sender: 'teacher',
-      body: u.text.slice(0, 1000), kind: media.kind,
-      fileId: media.fileId, fileName: media.fileName ?? null, mime: media.mime ?? null,
-      fromRole: 't', delivered, replyToId,
-      tgMsgIdStudent: delivered && sentMsgId ? BigInt(sentMsgId) : null,
-      isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
-    })
-  }
-  await markStudentThreadRead(target.studentId)
-  setConversation(u.chatId, 'teacher_reply', target.chatId)
-  await sendTelegramHtml(
-    u.chatId,
-    delivered
-      ? `✅ ${kindFa[media.kind] || 'فایل'} به ${escapeTelegramHtml(target.name)} رسید\n<i>گفتگو باز است — متن و فایل بعدی هم به او می‌رود.</i>`
-      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
-    {
-      keyboard: [
-        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
-        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
-      ],
-    }
-  )
-  void (await import('./sync')).kickSync()
-}
-
-/** رسانهٔ رسیده از شاگرد → جریان تحویل یا انتخاب تکلیف (۱۳) */
-async function handleIncomingMedia(u: TelegramUpdate): Promise<void> {
-  const t = await getTelegram()
-  if (t?.teacherChatId && u.chatId === t.teacherChatId) {
-    // دور ۳۵ (چت v2) — رسانهٔ دولطرفه: استاد هم عکس/ویس/فایل در گفتگوی فعال
-    // می‌فرستد. اگر گفتگویی باز نباشد، همان راهنمای قبلی می‌آید.
-    await handleTeacherChatMedia(u)
-    return
-  }
-  const who = await whoIsChat(u.chatId)
-  if (!who) return // غریبه — گیت ورود قبلاً جواب داده
-  // دور ۳۶ — رسانهٔ بدون فایل (موقعیت/مخاطب/نظرسنجی): تکلیف نیست، پیام گفتگوست.
-  // مستقیم همان مسیر «فایل آزاد» می‌رود: ثبت تاریخچه + فوروارد به استاد.
-  if (!u.media && u.meta && who.role === 'student') {
-    await sendFreeMediaToTeacher(u, who)
-    return
-  }
-  if (who.role !== 'student') {
-    await sendTelegramHtml(u.chatId, 'برای تحویل تکلیف، فایل را از گفتگوی خودِ شاگرد بفرست 🙏', { keyboard: mainKeyboard() })
-    return
-  }
-  const conv = peekConversation(u.chatId)
-  if (conv && conv.kind === 'submit') {
-    dropConversation(u.chatId)
-    await processSubmissionMedia(u, who, conv.refId)
-    return
-  }
-  // تکلیف انتخاب نشده — رسانه را نگه دار و بپرس
-  storePendingMedia(u.chatId, u.media!)
-  const keyboard = await taskPickerKeyboard(who.id, true)
-  if (!keyboard) {
-    pendingMedia.delete(u.chatId)
-    // نسخهٔ ۳۳ — تکلیف بازی نیست: فایل آزاد مستقیم برای استاد می‌رود (هر محتوایی، نه فقط متن)
-    await sendFreeMediaToTeacher(u, who)
-    return
-  }
-  // نسخهٔ ۳۳ — «فایل تکلیف نیست» هم گزینه است: هر فایلی مستقیم به استاد می‌رسد
-  const withFree: TgKeyboardButton[][] = [...keyboard]
-  withFree.splice(Math.max(0, withFree.length - 1), 0, [
-    { text: '📤 فایل تکلیف نیست — بفرست به استاد', callbackData: 'ff:1' },
-  ])
-  await sendTelegramHtml(
-    u.chatId,
-    '📤 گرفتمش! این فایل برای <b>کدام تکلیف</b> است؟\n(اگر تکلیف نیست، دکمهٔ آخر را بزن)',
-    { keyboard: withFree }
-  )
-}
-
-/**
- * نسخهٔ ۳۳ — فایل آزاد شاگرد → استاد (هر نوع محتوا، بدون تکلیف).
- * همان حکمِ پیام آزاد متنی: ماتریس اعلان استاد (studentMsg)، ضد-اسپمِ ساعتی،
- * «گیرندهٔ فعال» برای پاسخ استاد و دکمهٔ «پاسخ به شاگرد» زیر فایل.
- * اولویت ارسال: فورواردِ خودِ پیام (بدون دانلود) → دانلود و ارسال مجدد.
- */
-async function sendFreeMediaToTeacher(
-  u: TelegramUpdate,
-  who: { id: string; name: string },
-  presetMedia?: PendingMedia | null
-): Promise<void> {
-  const t = await getTelegram()
-  if (isSpammingChat(u.chatId)) {
-    await deliverPanel(u, 'آهسته‌تر 🙏 فایل‌های زیادی در ساعت فرستادی — کمی بعد دوباره بفرست.')
-    void logBotEvent({ kind: 'spam', title: 'فایل آزاد بیش از حد', chatId: u.chatId })
-    return
-  }
-  if (!t?.teacherChatId) {
-    await sendTelegramHtml(u.chatId, 'فایلت ثبت شد — ولی گفتگوی استاد هنوز به ربات وصل نیست 🙏', { keyboard: mainKeyboard() })
-    return
-  }
-  if (!(await teacherNotifOn('studentMsg'))) {
-    await sendTelegramHtml(u.chatId, 'فایلت ثبت شد — ولی استاد اعلان پیام شاگرد را خاموش کرده است 🙏', { keyboard: mainKeyboard() })
-    return
-  }
-  const media = presetMedia || u.media
-  // دور ۳۶ — رسانهٔ بدون فایل: meta جایگزین media است؛ فورواردِ خودِ پیام
-  // (messageId) موقعیت/مخاطب/نظرسنجی را عیناً به استاد می‌رساند.
-  if (!media && !u.meta) {
-    await sendTelegramHtml(u.chatId, 'فایلی برای ارسال پیدا نشد — دوباره بفرستش.', { keyboard: mainKeyboard() })
-    return
-  }
-  // گفتگوی پیوسته: پاسخ بعدی استاد بدون دکمه به همین شاگرد می‌رسد
-  await setTeacherReplyTarget(who.id)
-  const kindFa: Record<string, string> = {
-    photo: 'عکس', voice: 'ویس', audio: 'صدا', video: 'ویدیو',
-    document: 'فایل', animation: 'گیف', sticker: 'استیکر', video_note: 'ویدیو-پیام',
-    // دور ۳۶ — رسانه‌های بدون فایل
-    location: '📍 موقعیت', contact: '👤 مخاطب', poll: '📊 نظرسنجی',
-  }
-  const label = escapeTelegramHtml(who.name)
-  // دور ۳۶ — ریپلای بومی شاگرد روی پیام/فایل قبلی استاد → زمینهٔ «↩️ در جواب…»
-  let replyCtx = ''
-  let replyToId: string | null = null
-  if (u.replyToMessageId) {
-    const src = await findTeacherMsgByStudentTgId(who.id, u.replyToMessageId)
-    if (src) {
-      replyToId = src.id
-      const full = await db.chatMessage.findUnique({ where: { id: src.id }, select: { body: true, kind: true } })
-      if (full && full.kind === 'text' && full.body) {
-        replyCtx = `↩️ <i>در جواب پیام خودم: ${escapeTelegramHtml(full.body.slice(0, 80))}${full.body.length > 80 ? '…' : ''}</i>\n`
-      } else if (full) {
-        replyCtx = `↩️ <i>در جواب ${inboxPreview(full.body, full.kind)}ی خودم</i>\n`
-      }
-    }
-  }
-  // دور ۳۶ — پیش‌ثبت در تاریخچه (رسانهٔ شاگرد هم مثل متن ماندگار است)؛
-  // بعد از فوروارد موفق، message_id نسخهٔ استاد مهر می‌خورد.
-  // دور ۳۷ — ویرایش کپشن رسانه: ردیف همان پیام به‌روزرسانی می‌شود و به‌جای
-  // فوروارد تکراری، اطلاع ✏️ می‌رود (کپشن بدون فایل معنا ندارد — متن کافی است).
-  // دور ۳۸ — آلبوم: «یک» ردیف برای کل آلبوم. kind عکس/ویدئوی عضو اول، کپشن
-  // متن ردیف، و srcMsgId = پیامِ کپشن‌دار (کلید ویرایش). مُهر همهٔ اعضا بعد
-  // از فوروارد روی همین ردیف می‌نشیند.
-  const isAlbum = Boolean(u.albumMedia && u.albumMedia.length > 1 && !presetMedia)
-  const rec = await recordChatMessage({
-    studentId: who.id, sender: 'student',
-    body: (u.text || (u.meta ? u.meta.text : '')).slice(0, 1000),
-    kind: u.meta ? u.meta.kind : (media ? media.kind : 'text'),
-    fileId: media?.fileId ?? null, fileName: media?.fileName ?? null, mime: media?.mime ?? null,
-    fromRole: 's', delivered: Boolean(t?.teacherChatId), replyToId,
-    isEdit: u.isEdit,
-    srcMsgId: isAlbum
-      ? (u.albumCaptionMsgId != null ? BigInt(u.albumCaptionMsgId) : null)
-      : (u.messageId != null ? BigInt(u.messageId) : null),
-    srcChatId: u.chatId,
-  })
-  if (rec.ok && rec.edited) {
-    if (t?.teacherChatId) {
-      void sendTelegramHtml(
-        t.teacherChatId,
-        `✏️ <b>${escapeTelegramHtml(who.name)}</b> کپشن رسانه‌اش را ویرایش کرد:\n\n${escapeTelegramHtml((u.text || u.meta?.text || '…').slice(0, 800))}`
-      )
-    }
-    await deliverPanel(u, 'ویرایشش ثبت شد ✅')
-    await rememberSeenChat(u, who.name)
-    return
-  }
-  const album = isAlbum ? u.albumMedia! : null
-  const hdr = u.meta
-    ? `📤 <b>${label}</b> — ${kindFa[u.meta.kind] || 'رسانه'}${u.meta.text ? `: ${escapeTelegramHtml(u.meta.text.slice(0, 120))}` : ''}`
-    : album
-      ? `📤 <b>آلبوم از ${label}</b> (${album.length} رسانه)${u.text ? ` — ${escapeTelegramHtml(u.text.slice(0, 120))}` : ''}`
-      : `📤 <b>فایل از ${label}</b> (${kindFa[media?.kind || ''] || 'فایل'}) — تکلیف نیست`
-  void sendTelegramHtml(
-    t.teacherChatId,
-    `${hdr}\n${replyCtx}`,
-    // دور ۳۶ — پاسخ سریع زیر فورواردِ رسانه هم (مثل متن)
-    {
-      keyboard: [
-        [{ text: `💬 پاسخ به ${label.slice(0, 20)}`, callbackData: `reply:${u.chatId}` }],
-        ...quickReplyRows(who.id),
-      ],
-    }
-  )
-  let delivered = false
-  // دور ۳۸ — آلبوم: همهٔ اعضا یک‌جا با فوروارد ترتیبی — تلگرام پیام‌های
-  // هم‌گروه را در چت مقصد به‌صورت آلبوم بازسازی می‌کند.
-  if (album) {
-    let fwdOk = 0
-    const sentIds: number[] = []
-    for (const member of album) {
-      const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: t.teacherChatId, from_chat_id: u.chatId, message_id: member.messageId })
-      if (fr.ok && fr.result?.message_id) {
-        fwdOk++
-        sentIds.push(fr.result.message_id)
-      }
-    }
-    delivered = fwdOk === album.length
-    // مُهر همهٔ اعضا: ریپلای استاد روی «هر» عکس آلبوم به همین ردیف وصل می‌شود
-    if (fwdOk && rec.ok) for (const mid of sentIds) void stampChatMsgTgId(rec.id, 'teacher', mid)
-  } else if (!presetMedia && u.messageId) {
-    const fr = await tg<{ message_id?: number }>('forwardMessage', { chat_id: t.teacherChatId, from_chat_id: u.chatId, message_id: u.messageId })
-    delivered = fr.ok
-    // دور ۳۶ — مُهر message_id فوروارد روی ردیف ثبت‌شده (ریپلای بومی استاد)
-    if (fr.ok && rec.ok && fr.result?.message_id) {
-      void stampChatMsgTgId(rec.id, 'teacher', fr.result.message_id)
-    }
-  }
-  if (!delivered) {
-    if (u.meta && !media) {
-      // بازسازی متنی وقتی فوروارد نشد — محتوا از بین نمی‌رود
-      const r = await sendTelegramHtml(t.teacherChatId, `📤 <b>${label}</b> — ${kindFa[u.meta.kind] || 'رسانه'}: ${escapeTelegramHtml(u.meta.text.slice(0, 200))}`)
-      delivered = r.ok
-      if (r.ok && rec.ok) void stampChatMsgTgId(rec.id, 'teacher', r.messageId)
-    } else if (media) {
-      void sendChatAction(t.teacherChatId, 'upload_document')
-      const buffer = await downloadTelegramFile(media.fileId)
-      if (buffer) {
-        const fileName =
-          media.fileName ||
-          (media.kind === 'photo' ? `photo-${Date.now()}.jpg` : media.kind === 'voice' ? `voice-${Date.now()}.ogg` : `file-${Date.now()}`)
-        const r = await sendTelegramFile(t.teacherChatId, buffer, fileName, media.mime || 'application/octet-stream', {
-          caption: `📤 ${label}`,
-        })
-        delivered = r.ok
-        if (r.ok && rec.ok) void stampChatMsgTgId(rec.id, 'teacher', r.messageId)
-      }
-    }
-  }
-  await deliverPanel(
-    u,
-    delivered
-      ? '📤 فایلت به استاد رسید ✅\nاگر جواب بدهد همین‌جا خبرت می‌کنم.'
-      : 'فایل ثبت شد ولی الان به استاد نرسید 🙈 — دوباره بفرستش.'
-  )
-  await rememberSeenChat(u, who.name)
-  void logBotEvent({ kind: 'info', title: `فایل آزاد: ${who.name} (${u.meta ? u.meta.kind : media?.kind || 'text'})`, chatId: u.chatId, studentId: who.id })
-}
-
-/** ذخیرهٔ رسانه به‌عنوان تحویل تکلیف — ۱۳ */
-async function processSubmissionMedia(
-  u: TelegramUpdate,
-  who: { id: string; name: string },
-  taskId: string,
-  presetMedia?: PendingMedia
-): Promise<void> {
-  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true, submission: true } })
-  if (!task || task.studentId !== who.id) {
-    await sendTelegramHtml(u.chatId, 'این تکلیف مالِ تو نیست 🤔', { keyboard: mainKeyboard() })
-    return
-  }
-  const gate = await submissionGate(u, task)
-  if (!gate) return
-
-  const media = presetMedia || (u.media ? { ...u.media } : null)
-  if (!media) {
-    setConversation(u.chatId, 'submit', taskId)
-    await sendTelegramHtml(u.chatId, 'فایل یا متن تحویلت را بفرست.')
-    return
-  }
-  await sendTelegramHtml(u.chatId, '⏳ دارم فایلت را می‌گیرم…')
-  const buffer = await downloadTelegramFile(media.fileId)
-  if (!buffer) {
-    storePendingMedia(u.chatId, media)
-    setConversation(u.chatId, 'submit', taskId)
-    await sendTelegramHtml(u.chatId, 'فایل را نتوانستم بگیرم 🙈 دوباره بفرستش (حجمش باید زیر ۲۰ مگابایت باشد).')
-    return
-  }
-  const isAudio = (media.mime || '').startsWith('audio/') || media.kind === 'voice'
-  const fileName =
-    media.fileName ||
-    (media.kind === 'photo' ? `photo-${Date.now()}.jpg` : media.kind === 'voice' ? `voice-${Date.now()}.ogg` : `file-${Date.now()}`)
-  const mime = media.mime || 'application/octet-stream'
-
-  const { saveFile, getOrCreateStudentDriveFolder } = await import('./storage')
-  const folder = await getOrCreateStudentDriveFolder(task.student)
-  let storedKey: string
-  try {
-    storedKey = await saveFile(buffer, fileName, mime, { compressAudio: true, driveFolderId: folder })
-  } catch {
-    await sendTelegramHtml(u.chatId, 'ذخیرهٔ فایل ناموفق بود 🙈 دوباره امتحان کن.', { keyboard: mainKeyboard() })
-    return
-  }
-
-  const subData = {
-    driveLink: task.submission?.driveLink ?? null,
-    note: u.text ? u.text.slice(0, 500) : task.submission?.note ?? null,
-    fileName: isAudio ? (task.submission?.fileName ?? null) : fileName,
-    filePath: isAudio ? (task.submission?.filePath ?? null) : storedKey,
-    audioPath: isAudio ? storedKey : (task.submission?.audioPath ?? null),
-    audioName: isAudio ? fileName : (task.submission?.audioName ?? null),
-    submittedAt: new Date(),
-  }
-  await db.submission.upsert({ where: { taskId: task.id }, update: subData, create: { taskId: task.id, ...subData } })
-  await db.task.update({ where: { id: task.id }, data: { status: 'submitted' } })
-  await db.taskEdit.create({ data: { taskId: task.id, summary: `تحویل از تلگرام (${media.kind})` } }).catch(() => {})
-
-  await sendTelegramHtml(
-    u.chatId,
-    `📤 تحویل «<b>${escapeTelegramHtml(task.title)}</b>» ثبت شد ✅\nممنون! استاد خبردار شد — نتیجهٔ بررسی را همین‌جا می‌فرستم.`,
-    { keyboard: mainKeyboard() }
-  )
-  void logBotEvent({ kind: 'info', title: `تحویل از تلگرام: ${who.name} — ${task.title}`, chatId: u.chatId, studentId: who.id })
-
-  // اطلاع به استاد: متن + خودِ فایل (۶۲)
-  const t = await getTelegram()
-  if (t?.teacherChatId) {
-    void sendTelegramHtml(t.teacherChatId, `📥 <b>تحویل از تلگرام</b>\n${escapeTelegramHtml(who.name)} — «${escapeTelegramHtml(task.title)}»`)
-    void sendTelegramFile(t.teacherChatId, buffer, fileName, mime, { caption: `📤 ${escapeTelegramHtml(who.name)} — ${escapeTelegramHtml(task.title)}` })
-  }
-
-  await runSubmissionSideEffects(task.id)
-
-  // ——— آپلود خودکار در گوگل درایوِ خودِ شاگرد (نسخهٔ ۱۵) ———
-  void maybeUploadToStudentDrive(task, buffer, fileName, mime)
-}
-
-/**
- * آپلود خودکار تحویل در گوگل درایوِ شخصیِ شاگرد (نسخهٔ ۱۵).
- * اگر شاگرد وصل نباشد، بی‌صدا رد می‌شود — تحویلِ داخل ربات/پنل همیشه کامل است.
- */
-async function maybeUploadToStudentDrive(
-  task: { id: string; title: string; studentId: string },
-  buffer: Buffer,
-  fileName: string,
-  mime: string
-): Promise<void> {
-  try {
-    const { getStudentDrive, uploadToStudentDrive } = await import('./student-drive')
-    const conn = await getStudentDrive(task.studentId)
-    if (!conn) return // وصل نیست — بی‌صدا رد شو
-    const r = await uploadToStudentDrive(task.studentId, buffer, fileName, mime, task.title)
-    if (r.ok && r.link) {
-      await db.submission.update({ where: { taskId: task.id }, data: { studentDriveLink: r.link } }).catch(() => {})
-      const s = await db.student.findUnique({ where: { id: task.studentId }, select: { telegramChatId: true } })
-      if (s?.telegramChatId) {
-        void sendTelegramHtml(
-          s.telegramChatId,
-          [
-            `☁️ فایلت در <b>گوگل درایو خودت</b> هم ذخیره شد ✅`,
-            `پوشه: <code>Spanish_Academy_Homework</code> (با تاریخ امروز)`,
-            escapeTelegramHtml(r.link),
-          ].join('\n')
-        ).catch(() => {})
-      }
-    } else if (r.reason && r.reason !== 'not-connected' && r.reason !== 'drive-not-configured') {
-      // خطای واقعی — تحویلِ اصلی سالم است؛ فقط خبر می‌دهیم درایو پایش مشکل دارد
-      const s = await db.student.findUnique({ where: { id: task.studentId }, select: { telegramChatId: true } })
-      if (s?.telegramChatId) {
-        void sendTelegramHtml(
-          s.telegramChatId,
-          `☁️ ذخیرهٔ فایل در گوگل درایوت الان نشد (${escapeTelegramHtml(String(r.reason).slice(0, 80))}) — تحویلت داخل ربات کامل ثبت شد. بعداً خودکار دوباره امتحان می‌کنم.`
-        ).catch(() => {})
-      }
-    }
-  } catch { /* هرگز نباید مسیرِ اصلیِ تحویل را خراب کند */ }
-}
-
-/** متنِ شاگرد در جریان تحویل → ثبت به‌عنوان پیام تحویل (۱۳) */
-async function handleSubmitText(u: TelegramUpdate, taskId: string): Promise<void> {
-  const task = await db.task.findUnique({ where: { id: taskId }, include: { student: true, submission: true } })
-  if (!task) {
-    await sendTelegramHtml(u.chatId, 'این تکلیف دیگر موجود نیست 🤔', { keyboard: backRow('tasks') })
-    return
-  }
-  const who = await whoIsChat(u.chatId)
-  if (!who || who.role !== 'student' || who.id !== task.studentId) {
-    await sendTelegramHtml(u.chatId, '🔒 تحویل فقط از گفتگوی خودِ شاگرد انجام می‌شود.')
-    return
-  }
-  const gate = await submissionGate(u, task)
-  if (!gate) return
-  const note = u.text.slice(0, 500)
-  const subData = {
-    driveLink: task.submission?.driveLink ?? null,
-    note,
-    fileName: task.submission?.fileName ?? null,
-    filePath: task.submission?.filePath ?? null,
-    audioPath: task.submission?.audioPath ?? null,
-    audioName: task.submission?.audioName ?? null,
-    submittedAt: new Date(),
-  }
-  await db.submission.upsert({ where: { taskId: task.id }, update: subData, create: { taskId: task.id, ...subData } })
-  await db.task.update({ where: { id: task.id }, data: { status: 'submitted' } })
-  await db.taskEdit.create({ data: { taskId: task.id, summary: 'تحویل متنی از تلگرام' } }).catch(() => {})
-  await sendTelegramHtml(
-    u.chatId,
-    `📤 ثبت شد ✅ پیامِ تحویلت برای «<b>${escapeTelegramHtml(task.title)}</b>» ذخیره شد.\nاگر فایل/عکس/ویس هم داری، همین‌جا بفرست تا اضافه شود.`,
-    { keyboard: mainKeyboard() }
-  )
-  void logBotEvent({ kind: 'info', title: `تحویل متنی: ${who.name} — ${task.title}`, chatId: u.chatId, studentId: who.id })
-  // نسخهٔ ۳۲ — اعلان تحویل رسانه هم از ماتریس استاد می‌گذرد (قبلاً بی‌دکمه روشن می‌شد)
-  void notifyTeacher(`📥 <b>${escapeTelegramHtml(who.name)}</b> «${escapeTelegramHtml(task.title)}» را از تلگرام تحویل داد:\n«${escapeTelegramHtml(note.slice(0, 300))}»`, { event: 'submissions' })
-  await runSubmissionSideEffects(task.id)
-
-  // ——— نسخهٔ ۱۵: متنِ تحویل هم در درایوِ خودِ شاگرد ذخیره می‌شود ———
-  void maybeUploadToStudentDrive(
-    task,
-    Buffer.from(`📚 ${task.title}\n\n— پاسخ من —\n\n${note}`, 'utf8'),
-    `respuesta-${Date.now()}.txt`,
-    'text/plain'
-  )
-}
-
-/** قفل‌های تحویل (مهلت/بررسی‌شده/وابستگی) — مشابه صفحهٔ شاگرد */
-async function submissionGate(u: TelegramUpdate, task: { dueDate: Date | null; status: string; dependsOnTaskId: string | null; title: string }): Promise<boolean> {
-  if (task.dueDate && task.dueDate.getTime() < Date.now()) {
-    await sendTelegramHtml(
-      u.chatId,
-      '⏰ مهلت این تکلیف گذشته است. اگر وقت بیشتری لازم داری، دکمهٔ «مهلتم کم است» را در کارت تکلیف بزن تا استاد تمدیدش کند.'
-    )
-    return false
-  }
-  if (task.status === 'checked') {
-    await sendTelegramHtml(u.chatId, 'این تکلیف بررسی و نمره‌گذاری شده است ✅ برای تغییرش با استاد هماهنگ کن.')
-    return false
-  }
-  if (task.dependsOnTaskId) {
-    const dep = await db.task.findUnique({ where: { id: task.dependsOnTaskId } })
-    if (dep && dep.status !== 'submitted' && dep.status !== 'checked') {
-      await sendTelegramHtml(u.chatId, `🔒 این تکلیف هنوز باز نشده — اول «${escapeTelegramHtml(dep.title)}» را تحویل بده.`)
-      return false
-    }
-  }
-  return true
-}
-
-/** اثرهای جانبی مشترکِ هر تحویل (وب و تلگرام): XP، نشان، والد، وابسته، جفتی */
-export async function runSubmissionSideEffects(taskId: string): Promise<void> {
-  const task = await db.task.findUnique({
-    where: { id: taskId },
-    include: { student: true, submission: true },
-  })
-  if (!task || !task.submission) return
-  const onTime = task.dueDate ? task.submission.submittedAt.getTime() <= task.dueDate.getTime() : true
-
-  // ——— XP تحویل (۴۳): +۵ پایه، +۵ اگر به‌موقع ———
-  const f = await getBotFeatures()
-  if (f.xpEnabled) {
-    await db.student.update({ where: { id: task.studentId }, data: { xp: { increment: onTime ? 10 : 5 } } }).catch(() => {})
-  }
-
-  // ——— نشان‌های تازه (۴۵) ———
-  void checkAndNotifyBadges(task.studentId).catch(() => {})
-
-  // ——— والد: اعلان لحظه‌ای تحویل (۶۵) ———
-  if (task.student.parentChatId && f.parentInstant) {
-    void sendTelegramHtml(
-      task.student.parentChatId,
-      `📥 <b>${escapeTelegramHtml(task.student.name)}</b> تکلیف «${escapeTelegramHtml(task.title)}» را ${onTime ? '<b>به‌موقع</b>' : ''} تحویل داد ✅`
-    )
-  }
-
-  // ——— بازشدن تکلیف وابسته (۲۱) ———
-  const dependents = await db.task.findMany({
-    where: { dependsOnTaskId: taskId, studentId: task.studentId },
-    select: { id: true, title: true },
-  })
-  if (task.student.telegramChatId) {
-    for (const dep of dependents) {
-      void sendTelegramHtml(task.student.telegramChatId, `🔓 تکلیف بعدی‌ات باز شد: «<b>${escapeTelegramHtml(dep.title)}</b>»`)
-    }
-  }
-
-  // ——— تمرین جفتی: نتیجهٔ هر دو (۲۲) ———
-  if (task.pairId) await notifyPairResults(task.pairId).catch(() => {})
-}
-
-/** وقتی هر دو عضو تمرین جفتی تحویل دادند — نتیجه به هر دو (۲۲) */
-async function notifyPairResults(pairId: string): Promise<void> {
-  const f = await getBotFeatures()
-  if (!f.pairNotify) return
-  const tasks = await db.task.findMany({
-    where: { pairId },
-    include: { student: true, submission: true },
-  })
-  if (tasks.length < 2) return
-  const allSubmitted = tasks.every((t) => t.submission)
-  if (!allSubmitted) {
-    // اطلاع به هنوز-تحویل‌نداده‌ها
-    for (const t of tasks) {
-      if (t.submission || !t.student.telegramChatId) continue
-      const partner = tasks.find((x) => x.id !== t.id)
-      if (partner) {
-        void sendTelegramHtml(
-          t.student.telegramChatId,
-          `🤝 هم‌تمرینت <b>${escapeTelegramHtml(partner.student.name)}</b> بخش خودش را تحویل داد — نوبت توست!`
-        )
-      }
-    }
-    return
-  }
-  for (const t of tasks) {
-    if (!t.student.telegramChatId) continue
-    const partner = tasks.find((x) => x.id !== t.id)
-    if (!partner) continue
-    const mine = t.timeSpentMin
-    const theirs = partner.timeSpentMin
-    const timeLine =
-      mine && theirs
-        ? `\n⏱ زمان‌ها: تو ${faDigits(mine)} دقیقه — ${escapeTelegramHtml(partner.student.name)} ${faDigits(theirs)} دقیقه`
-        : ''
-    void sendTelegramHtml(
-      t.student.telegramChatId,
-      `🤝 <b>تمرین جفتی کامل شد!</b>\nتو و <b>${escapeTelegramHtml(partner.student.name)}</b> هر دو «${escapeTelegramHtml(t.title)}» را تحویل دادید ✅${timeLine}`
-    )
-  }
-}
-
-// ——— نشان‌ها (۴۵) ———
-
-/** محاسبهٔ نشان‌های تازه + پیام تبریک به شاگرد */
-export async function checkAndNotifyBadges(studentId: string): Promise<void> {
-  const student = await db.student.findUnique({ where: { id: studentId } })
-  if (!student) return
-  const tasks = await db.task.findMany({
-    where: { studentId, createdAt: { gte: new Date(Date.now() - 365 * 24 * 3600_000) } },
-    include: { submission: { select: { submittedAt: true, quality: true } } },
-  })
-  const { computeGamify } = await import('./gamify')
-  const stats = computeGamify(
-    tasks.map((t) => ({
-      status: t.status,
-      dueDate: t.dueDate ? t.dueDate.toISOString() : null,
-      submission: t.submission ? { submittedAt: t.submission.submittedAt.toISOString(), quality: t.submission.quality } : null,
-    }))
-  )
-  const earnedIds = stats.badges.filter((b) => b.earned).map((b) => b.id)
-  let prevIds: string[] = []
-  try {
-    prevIds = student.badges ? (JSON.parse(student.badges) as string[]) : []
-  } catch {
-    prevIds = []
-  }
-  const fresh = earnedIds.filter((id) => !prevIds.includes(id))
-  await db.student.update({ where: { id: studentId }, data: { badges: JSON.stringify(earnedIds) } }).catch(() => {})
-  if (fresh.length > 0 && student.telegramChatId) {
-    const all = stats.badges.filter((b) => fresh.includes(b.id))
-    void sendTelegramHtml(
-      student.telegramChatId,
-      [
-        '🏅 <b>نشان جدید گرفتی!</b>',
-        ...all.map((b) => `${b.icon} <b>${b.label}</b> — ${b.hint}`),
-        'آفرین! ادامه بده 🌟',
-      ].join('\n')
-    )
-    void logBotEvent({ kind: 'info', title: `نشان جدید: ${student.name} — ${all.map((b) => b.label).join('، ')}`, studentId })
-  }
-}
 
 // ——— جزئیات تکلیف + چک‌لیست تعاملی (۱۴/۱۸) ———
 
@@ -3954,241 +2873,6 @@ export async function shareResourceWithStudent(resourceId: string, studentId: st
   return res.ok ? { ok: true } : { ok: false, errorFa: res.errorFa }
 }
 
-// ——— پاسخ سریع استاد (۵۵) + گفتگوی پیوسته (۱۲) ———
-
-async function handleReplyCallback(u: TelegramUpdate, targetChatId: string): Promise<void> {
-  const t = await getTelegram()
-  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) {
-    void answerCallback(u, '🔒 فقط استاد')
-    return
-  }
-  setConversation(u.chatId, 'teacher_reply', targetChatId)
-  // گیرندهٔ فعال استاد همین شاگرد می‌شود — پیام‌های بعدی بدون دکمه به او می‌رسد
-  const st = await db.student.findFirst({ where: { telegramChatId: targetChatId, archived: false }, select: { id: true, name: true } })
-  if (st) {
-    await setTeacherReplyTarget(st.id)
-    // دور ۳۵ — استاد گفتگو را باز کرد: نخوانده‌های این شاگرد دیده‌شده
-    await markStudentThreadRead(st.id)
-  }
-  const cur = await getTeacherReplyTarget()
-  await sendTelegramHtml(
-    u.chatId,
-    `✍️ متن پاسخ را بنویس — مستقیم به گفتگوی ${escapeTelegramHtml(st?.name || cur?.name || 'شاگرد')} می‌رود.\n<i>گفتگو باز می‌ماند — هر پیام بعدی‌ات هم به او می‌رسد.</i>`
-  )
-}
-
-async function handleTeacherReplyText(u: TelegramUpdate, targetChatId: string): Promise<void> {
-  const t = await getTelegram()
-  if (!t?.teacherChatId || u.chatId !== t.teacherChatId) return
-  const student = await db.student.findFirst({ where: { telegramChatId: targetChatId, archived: false } })
-  const name = student?.name || null
-  // ——— دور ۳۶: ریپلای بومی استاد ———
-  // استاد روی پیامِ فورواردشدهٔ شاگرد «Reply» زده: از روی message_id همان
-  // فوروارد، ChatMessage اصلی پیدا می‌شود و پیام استاد به آن وصل می‌گردد
-  // (replyToId)؛ در چت شاگرد هم با reply_parameters به همان پیام می‌چسبد.
-  let replyToId: string | null = null
-  let nativeReplyId: number | null = null
-  if (u.replyToMessageId) {
-    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
-    if (src && src.studentId === student?.id) {
-      replyToId = src.id
-      // در چت شاگرد، پیام استاد به نسخهٔ تحویل‌شدهٔ همان پیام می‌چسبد
-      const dst = await db.chatMessage.findUnique({ where: { id: src.id }, select: { tgMsgIdStudent: true } })
-      nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
-    }
-  }
-  const r = nativeReplyId
-    ? await sendTelegramHtmlWithReply(
-        targetChatId,
-        `💬 <b>پاسخ استاد${name ? ` به ${escapeTelegramHtml(name)}` : ''}:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
-        nativeReplyId,
-        [[{ text: '👁 خواندم', callbackData: 'chseen' }]]
-      )
-    : await sendTelegramHtml(
-        targetChatId,
-        `💬 <b>پاسخ استاد${name ? ` به ${escapeTelegramHtml(name)}` : ''}:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
-        // دور ۳۵ (چت v2) — شاگرد با «خواندم» رسید خواندن را برمی‌گرداند
-        { keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]] }
-      )
-  // دور ۳۵ (چت v2) — پاسخ استاد هم در تاریخچه ثبت می‌شود؛ و چون خودِ استاد
-  // این‌جا جواب داده، کل نخوانده‌های این شاگرد «دیده‌شده» علامت می‌خورد.
-  // دور ۳۶ — replyToId و tgMsgIdStudent (برای ریپلای بعدی شاگرد) هم می‌نشیند.
-  if (student) {
-    const rec = await recordChatMessage({
-      studentId: student.id, sender: 'teacher', body: u.text.slice(0, 1500), kind: 'text',
-      fromRole: 't', delivered: r.ok, replyToId,
-      tgMsgIdStudent: r.ok && r.messageId ? BigInt(r.messageId) : null,
-      isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
-    })
-    await markStudentThreadRead(student.id)
-    // دور ۳۷ — ویرایش پیام استاد: اطلاع ✏️ به شاگرد، نه پیام تازه
-    if (rec.ok && rec.edited) {
-      void sendTelegramHtml(
-        targetChatId,
-        `✏️ <i>استاد پیامش را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`
-      )
-      return
-    }
-  }
-  // گفتگو ادامه دارد (۱۲): مسلح‌ماندن + گیرندهٔ فعال
-  setConversation(u.chatId, 'teacher_reply', targetChatId)
-  if (student) await setTeacherReplyTarget(student.id)
-  await sendTelegramHtml(
-    u.chatId,
-    r.ok
-      ? `✅ رسید به ${escapeTelegramHtml(name || 'شاگرد')}\n<i>گفتگو باز است — همین‌طور بنویس؛ دکمه‌های زیر فقط برای تغییر/پایان.</i>`
-      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
-    {
-      keyboard: [
-        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
-        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
-      ],
-    }
-  )
-}
-
-/**
- * دور ۳۶ — مسیر واحدِ پاسخ متنی استاد به یک شاگرد مشخص.
- * replySrcId = ChatMessageای که استاد روی فورواردش ریپلای زده (اگر ریپلای بومی بود).
- */
-async function handleTeacherReplyToStudent(
-  u: TelegramUpdate,
-  studentId: string,
-  studentName: string,
-  studentChatId: string,
-  replySrcId: string | null
-): Promise<void> {
-  // در چت شاگرد به نسخهٔ تحویل‌شدهٔ پیامِ مبنا می‌چسبد (ریپلای بومی)
-  let nativeReplyId: number | null = null
-  if (replySrcId) {
-    const dst = await db.chatMessage.findUnique({ where: { id: replySrcId }, select: { tgMsgIdStudent: true } })
-    nativeReplyId = dst?.tgMsgIdStudent != null ? Number(dst.tgMsgIdStudent) : null
-  }
-  // دور ۳۷ — ثبت «قبل از» ارسال: chatMsgId همراه ارسال می‌رود؛ چه مستقیم
-  // بروند (مُهر خودکار در sendCoreInner) چه به صف (retry مُهر می‌زند).
-  // ترتیب معکوسِ قبلی باعث می‌شد تحویل از صف، بی‌نگاشت بماند.
-  const recPre = await recordChatMessage({
-    studentId, sender: 'teacher', body: u.text.slice(0, 1500), kind: 'text',
-    fromRole: 't', delivered: true, replyToId: replySrcId,
-    isEdit: u.isEdit, srcMsgId: u.messageId != null ? BigInt(u.messageId) : null, srcChatId: u.chatId,
-  })
-  if (recPre.ok && recPre.edited) {
-    if (u.text.trim()) {
-      void sendTelegramHtml(
-        studentChatId,
-        `✏️ <i>استاد پیامش را ویرایش کرد:</i>\n\n${escapeTelegramHtml(u.text.slice(0, 800))}`
-      )
-    }
-    return
-  }
-  const sendOpts = recPre.ok
-    ? {
-        keyboard: [[{ text: '👁 خواندم', callbackData: 'chseen' }]] as TgKeyboardButton[][],
-        replyToMessageId: nativeReplyId ?? undefined,
-        chatMsgId: recPre.id,
-      }
-    : undefined
-  const r = nativeReplyId
-    ? await sendTelegramHtmlWithReply(
-        studentChatId,
-        `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
-        nativeReplyId,
-        [[{ text: '👁 خواندم', callbackData: 'chseen' }]],
-        sendOpts?.chatMsgId
-      )
-    : await sendTelegramHtml(
-        studentChatId,
-        `💬 <b>پیام استاد:</b>\n\n${escapeTelegramHtml(u.text.slice(0, 1500))}`,
-        sendOpts
-      )
-  // تحویلِ ناموفق که به صف هم نرفت → ردیف همان‌جا «تحویل‌نشده» می‌ماند
-  if (!r.ok && !r.queued && recPre.ok) {
-    void db.chatMessage.update({ where: { id: recPre.id }, data: { delivered: false } }).catch(() => {})
-  }
-  await markStudentThreadRead(studentId)
-  setConversation(u.chatId, 'teacher_reply', studentChatId)
-  await setTeacherReplyTarget(studentId)
-  await sendTeacherChatConfirm(u, studentName, r.ok)
-}
-
-/**
- * پیام آزادِ استاد (۱۲): به گیرندهٔ فعال (آخرین شاگردِ در حال گفتگو) می‌رود.
- * اگر گیرنده‌ای نیست — شاگرد وصل‌شده را با دکمه انتخاب می‌کند.
- */
-async function handleTeacherFreeText(u: TelegramUpdate): Promise<void> {
-  // ——— دور ۳۶: ریپلای بومی استاد بر گیرندهٔ فعال مقدم است ———
-  // استاد روی پیامِ فورواردشدهٔ شاگردِ الف ریپلای زده در حالی که گیرندهٔ
-  // فعال شاگردِ ب است؟ پیام به «الف» می‌رود — همان چیزی که کاربر تلگرام
-  // انتظار دارد. گفتگوی فعال هم به الف سوییچ می‌شود.
-  if (u.replyToMessageId) {
-    const src = await findStudentMsgByTeacherTgId(u.replyToMessageId)
-    if (src) {
-      const st = await db.student.findUnique({ where: { id: src.studentId }, select: { id: true, name: true, telegramChatId: true } })
-      if (st?.telegramChatId) {
-        await handleTeacherReplyToStudent(u, st.id, st.name, st.telegramChatId, src.id)
-        return
-      }
-    }
-  }
-  const target = await getTeacherReplyTarget()
-  if (target) {
-    await handleTeacherReplyToStudent(u, target.studentId, target.name, target.chatId, null)
-    return
-  }
-  // هنوز گیرنده‌ای نیست — شاگردهای وصل‌شده را دکمه‌ای پیشنهاد بده
-  const students = await db.student.findMany({
-    where: { archived: false, telegramChatId: { not: null } },
-    orderBy: { name: 'asc' },
-    take: 8,
-    select: { id: true, name: true },
-  })
-  const last = strangerRepliedAt.get(u.chatId) || 0
-  const hint =
-    Date.now() - last > STRANGER_REPLY_COOLDOWN_MS
-      ? 'استاد جان 👋 برای گفتگو با شاگرد، اول گیرنده را انتخاب کن — بعدش پیامت مستقیم به او می‌رود.\n'
-      : ''
-  if (strangerRepliedAt.size > 200) sweepStrangerMaps()
-  if (students.length === 0) {
-    await sendTelegramHtml(
-      u.chatId,
-      `${hint}هنوز شاگردی تلگرامش را وصل نکرده — از «➕ شاگرد جدید» لینک اتصال را برایش بفرست.`,
-      { keyboard: teacherMenuButtons() }
-    )
-    if (hint) strangerRepliedAt.set(u.chatId, Date.now())
-    return
-  }
-  const rows: TgKeyboardButton[][] = []
-  for (let i = 0; i < students.length; i += 2) {
-    rows.push(
-      students.slice(i, i + 2).map((s) => ({
-        text: s.name.length > 22 ? s.name.slice(0, 21) + '…' : s.name,
-        callbackData: `v6:msgto:${s.id}`,
-      }))
-    )
-  }
-  rows.push([{ text: '🧑‍🏫 پنل مدیریت', callbackData: 'v6:menu' }])
-  await sendTelegramHtml(
-    u.chatId,
-    `${hint}<b>این پیام برای کدام شاگرد برود؟</b>\n<i>بعد از انتخاب، پیامت را دوباره بفرست — از آن به بعد گفتگو باز می‌ماند.</i>`,
-    { keyboard: rows }
-  )
-  if (hint) strangerRepliedAt.set(u.chatId, Date.now())
-}
-
-async function sendTeacherChatConfirm(u: TelegramUpdate, name: string, delivered: boolean): Promise<void> {
-  await sendTelegramHtml(
-    u.chatId,
-    delivered
-      ? `✅ رسید به ${escapeTelegramHtml(name)}\n<i>گفتگو باز است — همین‌طور بنویس؛ دکمه‌های زیر برای تغییر/پایان.</i>`
-      : 'ارسال نشد 🙈 شاید شاگرد ربات را بلاک کرده باشد.',
-    {
-      keyboard: [
-        [{ text: '👥 تغییر گیرنده', callbackData: 'v6:pickmsg' }],
-        [{ text: '❌ پایان گفتگو', callbackData: 'teacher_chat_end' }],
-      ],
-    }
-  )
-}
 
 // ——— نظرسنجی پایان جلسه (۳۱) ———
 
-- 
2.47.3

