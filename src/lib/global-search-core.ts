/**
 * دور ۸۷ — هستهٔ خالصِ جست‌وجوی سراسریِ پنل (بندِ ۸۶ نقشهٔ راه).
 *
 * پیشینه: جست‌وجوی Ctrl+K (دور ۸۱) فقط روی «دادهٔ بارگذاری‌شدهٔ» برنامه
 * (AppData) با toLowerCase().includes کار می‌کرد — نه دفتر کل و پیام‌ها را
 * می‌دید (اصلاً در AppData نیستند)، نه «۹۰» را با «۹۰» پیدا می‌کرد و نه
 * «علی گرامر» (دو واژه) را AND می‌کرد. این هسته موتورِ مشترکِ سمتِ مسیر
 * /api/search و پالت است؛ صفر I/O — همان الگوی هسته‌های خالصِ دورهای ۷۹/۸۲.
 *
 * تصمیم‌های طراحی (قفل‌شده در round87-global-search.test.ts):
 *  • نرمال‌سازی «طول‌ثابت» نویسه‌به‌نویسه — ارقام فارسی/عربی → ASCII،
 *    ي→ی و ك→ک و أ/إ/آ→ا و ة→ه، نیم‌فاصله (ZWNJ) → فاصله. چون طول عوض
 *    نمی‌شود، ایندکسِ یافته‌شده در متنِ نرمال دقیقاً بر متنِ اصلی منطبق است
 *    و بریدهٔ متن (excerpt) بدون انحراف بریده می‌شود.
 *  • تطبیق AND در سطحِ «ردیف»: هر واژه باید در دست‌کم یکی از فیلدهای
 *    همان ردیف باشد — «علی» در نام + «گرامر» در یادداشت = جواب.
 *  • امتیازدهی عددیِ قطعی: هر واژهٔ حاضرِ فیلد +۱؛ همهٔ واژه‌ها در همان فیلد +۴؛
 *    کلِ عبارتِ پیوسته در فیلد +۶؛ آغازِ فیلد با واژهٔ اول +۳؛ فیلدهای
 *    برندهٔ دیگرِ ردیف هر کدام +۱. ترتیبِ برابر = ترتیبِ ورودی (پایدار).
 *  • سقفِ هر گروه ثابت و مرتبِ گروه‌ها طبق تعریف — خروجیِ مسیر و پالت همیشه
 *    یک‌شکل است.
 */

/** تبِ مقصدِ نتیجه در پنل استاد — زیرمجموعهٔ TabId پنل */
export type SearchTargetTab = 'students' | 'tasks' | 'drive' | 'messages'

/** کلیدهای گروه — ترتیبِ همین آرایه ترتیبِ نمایش است */
export const SEARCH_GROUP_DEFS = [
  { key: 'students', label: 'شاگردها', limit: 6 },
  { key: 'tasks', label: 'تکالیف', limit: 6 },
  { key: 'sessions', label: 'جلسات', limit: 5 },
  { key: 'docs', label: 'دفتر کل', limit: 6 },
  { key: 'messages', label: 'پیام‌ها', limit: 6 },
] as const

export type SearchGroupKey = (typeof SEARCH_GROUP_DEFS)[number]['key']

/** حداقل/حداکثر طول عبارتِ جست‌وجو (fail-closed) */
export const SEARCH_MIN_Q = 2
export const SEARCH_MAX_Q = 80

/** یک ردیفِ قابل‌جست‌وجو که مسیر از DB می‌سازد و به هسته می‌دهد */
export interface SearchRow {
  id: string
  /** عنوانِ اصلیِ نتیجه (نام شاگرد، عنوان تکلیف، نام فایل، …) */
  title: string
  /** زیرنویس (سطح، شاگردِ صاحب، …) — اختیاری */
  sub?: string | null
  /** تاریخِ ISO برای نمایش — اختیاری */
  at?: string | null
  /** فیلدهای متنیِ قابل‌جست‌وجو — اولین فیلدِ برنده «زمینه» می‌شود */
  fields: { label: string; value: string | null }[]
  group: SearchGroupKey
  tab: SearchTargetTab
}

export interface SearchHit {
  id: string
  title: string
  sub: string | null
  at: string | null
  /** برچسبِ فیلدِ برنده + بریدهٔ متنِ پیدا شده */
  context: string | null
  group: SearchGroupKey
  tab: SearchTargetTab
  score: number
}

export interface SearchGroup {
  key: SearchGroupKey
  label: string
  hits: SearchHit[]
}

// ————— نرمال‌سازیِ طول‌ثابت —————

const CHAR_FOLD: Record<string, string> = {
  // ارقام فارسی
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  // ارقام عربی
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  // الف/ی/ک/ه‌های هم‌نویس
  'ي': 'ی', 'ك': 'ک', 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ة': 'ه',
  // نیم‌فاصله → فاصله (طول‌ثابت؛ برای excerpt ایندکس را نمی‌لغزاند)
  '\u200c': ' ',
}

/** نرمال‌سازیِ متن برای تطبیق — طولِ خروجی = طولِ ورودی */
export function normalizeSearch(s: string): string {
  let out = ''
  for (const ch of s.toLowerCase()) out += CHAR_FOLD[ch] ?? ch
  return out
}

/** واژه‌سازیِ عبارت — روی متنِ نرمال؛ واژهٔ خالی حذف می‌شود */
export function searchTokens(q: string): string[] {
  return normalizeSearch(q).split(/\s+/).filter((t) => t.length > 0)
}

/** اعتبارسنجیِ fail-closedِ عبارت — null یعنی مجاز */
export function searchQueryError(q: string): string | null {
  const trimmed = q.trim()
  if (trimmed.length === 0) return 'عبارتِ جست‌وجو را بنویس'
  if (trimmed.length < SEARCH_MIN_Q) return `حداقل ${SEARCH_MIN_Q} نویسه لازم است`
  if (trimmed.length > SEARCH_MAX_Q) return `عبارتِ جست‌وجو بیش از حد بلند است (حداکثر ${SEARCH_MAX_Q})`
  return null
}

// ————— امتیازدهی —————

/**
 * امتیازِ یک فیلدِ نرمال‌شده نسبت به واژه‌ها؛ 0 = هیچ واژه‌ای نیست.
 * هر واژهٔ حاضر +۱؛ اگر همین فیلدِ تنها همهٔ واژه‌ها را دارد +۴؛
 * کلِ عبارتِ پیوسته در فیلد +۶؛ آغازِ فیلد با واژهٔ اول +۳.
 * (تطبیقِ ANDِ نهایی در سطحِ ردیف انجام می‌شود — اینجا امتیازِ فیلد است.)
 */
export function fieldScore(normValue: string, tokens: string[]): number {
  if (tokens.length === 0 || normValue.length === 0) return 0
  let present = 0
  for (const t of tokens) {
    if (normValue.includes(t)) present++
  }
  if (present === 0) return 0
  let score = present
  if (present === tokens.length) score += 4
  if (normValue.includes(tokens.join(' '))) score += 6
  if (normValue.startsWith(tokens[0])) score += 3
  return score
}

/** بریدهٔ متنِ پیدا شده — روی متنِ اصلی؛ ایندکس از متنِ نرمال (طول‌ثابت) */
export function searchExcerpt(text: string, tokens: string[], max = 56): string | null {
  if (tokens.length === 0 || !text) return null
  const norm = normalizeSearch(text)
  const hit = tokens.find((t) => norm.includes(t))
  if (!hit) return null
  const idx = norm.indexOf(hit)
  const start = Math.max(0, idx - 10)
  const end = Math.min(text.length, idx + hit.length + (max - 10 - Math.min(hit.length, max - 12)))
  const body = text.slice(start, end)
  return `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`
}

/**
 * رتبه‌بندیِ یک گروه: تطبیقِ AND در «سطحِ ردیف» — هر واژه باید در دست‌کم
 * یکی از فیلدهای همان ردیف باشد («علی» در نام + «گرامر» در یادداشت =
 * جواب). امتیازِ ردیف = بیشترین امتیازِ فیلد + ۱ به‌ازای هر فیلدِ برندهٔ
 * دیگر؛ فیلدِ برندهٔ اصلی زمینهٔ متن را می‌سازد. ترتیبِ برابر = ترتیبِ
 * ورودی (پایدار).
 */
export function searchRows(rows: SearchRow[], q: string, limit: number): SearchHit[] {
  const tokens = searchTokens(q)
  if (tokens.length === 0) return []
  const scored: SearchHit[] = []
  for (const row of rows) {
    const normFields: { label: string; value: string; norm: string; score: number }[] = []
    for (const f of row.fields) {
      if (!f.value) continue
      const norm = normalizeSearch(f.value)
      normFields.push({ label: f.label, value: f.value, norm, score: fieldScore(norm, tokens) })
    }
    // ANDِ ردیفی: هر واژه در دست‌کم یک فیلدِ همین ردیف
    let allFound = true
    for (const t of tokens) {
      if (!normFields.some((nf) => nf.norm.includes(t))) {
        allFound = false
        break
      }
    }
    if (!allFound) continue
    let best = 0
    let bestIdx = -1
    let winners = 0
    for (let i = 0; i < normFields.length; i++) {
      const s = normFields[i].score
      if (s > 0) winners++
      if (s > best) { best = s; bestIdx = i }
    }
    if (best === 0 || bestIdx < 0) continue
    const winner = normFields[bestIdx]
    scored.push({
      id: row.id,
      title: row.title,
      sub: row.sub ?? null,
      at: row.at ?? null,
      context: `${winner.label}: ${searchExcerpt(winner.value, tokens) ?? winner.value.slice(0, 56)}`,
      group: row.group,
      tab: row.tab,
      score: best + (winners - 1),
    })
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, Math.max(0, limit))
}

/** همهٔ گروه‌ها به ترتیبِ تعریف؛ گروه‌های خالی حذف می‌شوند */
export function rankGroups(rows: SearchRow[], q: string): { groups: SearchGroup[]; total: number } {
  const groups: SearchGroup[] = []
  let total = 0
  for (const def of SEARCH_GROUP_DEFS) {
    const hits = searchRows(
      rows.filter((r) => r.group === def.key),
      q,
      def.limit,
    )
    if (hits.length === 0) continue
    total += hits.length
    groups.push({ key: def.key, label: def.label, hits })
  }
  return { groups, total }
}
