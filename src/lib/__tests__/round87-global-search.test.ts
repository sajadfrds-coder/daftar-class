/**
 * دور ۸۷ — قفل‌های جست‌وجوی سراسریِ پنل (بندِ ۸۶ نقشهٔ راه) + ناوبریِ کیبورد.
 *
 *  ۱) هستهٔ خالص (بدون I/O): نرمال‌سازیِ طول‌ثابتِ فارسی (ارقام، ي/ك، آ،
 *     نیم‌فاصله)، AND واژه‌ها، امتیازِ قطعی، بریدهٔ متن، اعتبارسنجیِ
 *     fail-closed، سقفِ گروه‌ها و ترتیبِ تعریف‌شده.
 *  ۲) گاردهای مسیرِ /api/search: دروازهٔ استاد، مالکیتِ شاگردان (owner همه)،
 *     اعتبارسنجیِ عبارت، خوانشِ موازیِ پنج شاخه با سقفِ پیش‌برداشت،
 *     رتبه‌بندی فقط از هستهٔ خالص، no-store.
 *  ۳) گاردهای پالت: debounceٔ سرور، fallback محلی روی «همان هسته»، نتیجهٔ
 *     تگ‌شده با عبارت (بدون setState-in-effect)، ناوبریِ ↓/↑/Home/End/Enter،
 *     listbox/option + aria-activedescendant، Ctrl+K سرِ جای خودش.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect, describe } from 'bun:test'
import {
  normalizeSearch,
  searchTokens,
  searchQueryError,
  fieldScore,
  searchExcerpt,
  searchRows,
  rankGroups,
  SEARCH_GROUP_DEFS,
  SEARCH_MIN_Q,
  SEARCH_MAX_Q,
  type SearchRow,
} from '../global-search-core'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

// ————————— ۱) نرمال‌سازی —————————

describe('دور ۸۷ — نرمال‌سازیِ طول‌ثابت', () => {
  test('ارقامِ فارسی و عربی → ASCII', () => {
    expect(normalizeSearch('۹۰')).toBe('90')
    expect(normalizeSearch('٠١٢')).toBe('012')
    expect(normalizeSearch('گرامر۵')).toBe('گرامر5')
  })
  test('ي/ك/أ/إ/آ/ة → ی/ک/ا/ا/ا/ه', () => {
    expect(normalizeSearch('علي')).toBe('علی')
    expect(normalizeSearch('مكالمه')).toBe('مکالمه')
    expect(normalizeSearch('آبان')).toBe('ابان')
    expect(normalizeSearch('إلهام')).toBe('الهام')
    expect(normalizeSearch('كتابة')).toBe('کتابه')
  })
  test('نیم‌فاصله (ZWNJ) → فاصله؛ طولِ کل عوض نمی‌شود', () => {
    expect(normalizeSearch('می\u200cروم')).toBe('می روم')
    expect(normalizeSearch('می‌روم').length).toBe('می‌روم'.length)
    expect(normalizeSearch('سلام').length).toBe(4)
  })
  test('حروفِ بزرگِ لاتین پایین‌می‌آیند', () => {
    expect(normalizeSearch('Alireza')).toBe('alireza')
  })
})

// ————————— ۲) واژه‌سازی و اعتبارسنجی —————————

describe('دور ۸۷ — searchTokens و searchQueryError', () => {
  test('واژه‌سازی روی متنِ نرمال؛ واژهٔ خالی حذف', () => {
    expect(searchTokens('علی  گرامر')).toEqual(['علی', 'گرامر'])
    expect(searchTokens('علی\u200c90')).toEqual(['علی', '90'])
    expect(searchTokens('  ')).toEqual([])
    expect(searchTokens('')).toEqual([])
  })
  test('fail-closed: خالی/کوتاه/بلند', () => {
    expect(searchQueryError('')).not.toBeNull()
    expect(searchQueryError('ع')).not.toBeNull()
    expect(searchQueryError('ع  ')).not.toBeNull() // فقط فاصله — trim همان یک نویسه
    expect(searchQueryError('ع'.repeat(SEARCH_MAX_Q + 1))).not.toBeNull()
    expect(searchQueryError('علی')).toBeNull()
    expect(searchQueryError('a'.repeat(SEARCH_MAX_Q))).toBeNull()
    expect(SEARCH_MIN_Q).toBe(2)
    expect(SEARCH_MAX_Q).toBe(80)
  })
})

// ————————— ۳) تطبیق و امتیاز —————————

describe('دور ۸۷ — fieldScore: AND واژه‌ها و امتیازِ قطعی', () => {
  test('تطبیقِ AND در سطحِ ردیف است — فیلدِ تک‌واژه امتیازِ همان واژه را دارد', () => {
    expect(fieldScore(normalizeSearch('علی گرامر گذشته'), ['علی', 'گرامر'])).toBeGreaterThan(0)
    // «آواز» غایب است؛ امتیازِ فیلد فقط همان واژهٔ حاضر است (بدون شروع) — ردِ نهایی در searchRows
    expect(fieldScore(normalizeSearch('متنِ علی'), ['علی', 'آواز'])).toBe(1)
    // «۹۰» با «90» یکی است
    expect(fieldScore(normalizeSearch('نمرهٔ ۹۰'), ['90'])).toBeGreaterThan(0)
  })
  test('امتیازِ فیلد: هر واژهٔ حاضر +۱؛ همهٔ واژه‌ها +۴؛ کلِ پیوسته +۶؛ آغاز +۳', () => {
    const t = ['علی']
    expect(fieldScore(normalizeSearch('علی'), t)).toBe(1 + 4 + 6 + 3) // همه + کل + شروع
    expect(fieldScore(normalizeSearch('استادِ علی از تهران'), t)).toBe(1 + 4 + 6) // شروع نیست
    expect(fieldScore(normalizeSearch('گرامرِ علی'), ['علی', 'گرامر'])).toBe(2 + 4) // هر دو، ولی کلِ پیوسته نیست
    // AND در سطحِ ردیف است، نه فیلد: فیلدِ تک‌واژه فقط امتیازِ همان واژه را دارد
    expect(fieldScore(normalizeSearch('استادِ علی رضایی'), ['علی', 'گرامر'])).toBe(1)
    expect(fieldScore('', t)).toBe(0)
    expect(fieldScore('x', [])).toBe(0)
  })
  test('امتیاز عددِ قطعی است — دو فیلدِ هم‌متن همان امتیاز', () => {
    const t = ['گرامر']
    expect(fieldScore(normalizeSearch('گرامر درس ۵'), t)).toBe(
      fieldScore(normalizeSearch('گرامر درس ۵'), t),
    )
  })
})

// ————————— ۴) بریدهٔ متن —————————

describe('دور ۸۷ — searchExcerpt', () => {
  test('پنجرهٔ متنِ اصلی با سه‌نقطهٔ آغاز — فارسی با نیم‌فاصله', () => {
    const text = 'درسِ چهارم: صرفِ فعلِ «می\u200cرفتم» و گرامرِ گذشتهِ استمراری'
    const ex = searchExcerpt(text, ['رفتم'])
    expect(ex).not.toBeNull()
    expect(ex!.includes('رفتم')).toBe(true)
    expect(ex!.startsWith('…')).toBe(true)
    expect(ex!.length).toBeLessThanOrEqual(60)
  })
  test('بدون تطبیق = null؛ متنِ کوتاه بدون سه‌نقطه', () => {
    expect(searchExcerpt('گرامر درس', ['آواز'])).toBeNull()
    const short = searchExcerpt('گرامر', ['گرامر'])
    expect(short).toBe('گرامر')
    expect(searchExcerpt('', ['x'])).toBeNull()
  })
})

// ————————— ۵) رتبه‌بندی و گروه‌ها —————————

const row = (over: Partial<SearchRow> & { id: string }): SearchRow => ({
  title: over.id,
  sub: null,
  at: null,
  fields: [{ label: 'متن', value: over.id }],
  group: 'students',
  tab: 'students',
  ...over,
})

describe('دور ۸۷ — searchRows و rankGroups', () => {
  test('AND در سطح ردیف، OR در سطح فیلدها؛ برندهٔ زمینه = بهترین فیلد', () => {
    const rows = [
      row({ id: 'a', fields: [{ label: 'نام', value: 'علی رضایی' }, { label: 'یادداشت', value: 'گرامرِ گذشته' }] }),
      row({ id: 'b', fields: [{ label: 'نام', value: 'مریم' }, { label: 'یادداشت', value: 'آواز' }] }),
    ]
    // «علی گرامر»: هر دو واژه ولی در دو فیلدِ متفاوتِ یک ردیف — همان ردیفِ a جواب می‌دهد
    const hits = searchRows(rows, 'علی گرامر', 10)
    expect(hits.map((h) => h.id)).toEqual(['a'])
    expect(hits[0].context).not.toBeNull()
    expect(searchRows(rows, 'علی آواز', 10)).toEqual([])
    expect(searchRows(rows, 'آواز', 10).map((h) => h.id)).toEqual(['b'])
  })
  test('سقفِ گروه و ترتیبِ امتیازیِ پایدار', () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      row({ id: `s${i}`, group: 'students' as const, fields: [{ label: 'نام', value: i === 0 ? 'علی شاگردِ اول' : `علی شمارهٔ ${i}` }] }),
    )
    const hits = searchRows(rows, 'علی', 6)
    expect(hits.length).toBe(6)
    expect(hits[0].id).toBe('s0') // امتیازِ بالاتر: شروع با واژهٔ اول
  })
  test('rankGroups: ترتیبِ تعریف، حذفِ گروهِ خالی، جمعِ total', () => {
    const rows = [
      row({ id: 'st1', group: 'students', tab: 'students', fields: [{ label: 'نام', value: 'علی' }] }),
      row({ id: 'd1', group: 'docs', tab: 'drive', title: 'گرامر.pdf', fields: [{ label: 'نام فایل', value: 'گرامر.pdf' }] }),
      row({ id: 'm1', group: 'messages', tab: 'messages', fields: [{ label: 'متن', value: 'سلام، گرامر را دیدی؟' }] }),
    ]
    const { groups, total } = rankGroups(rows, 'گرامر')
    expect(groups.map((g) => g.key)).toEqual(['docs', 'messages']) // students خالی → حذف
    expect(total).toBe(2)
    expect(groups[0].label).toBe('دفتر کل')
    expect(groups[1].hits[0].tab).toBe('messages')
  })
  test('تعریفِ گروه‌ها: پنج شاخه با برچسبِ فارسی و سقفِ مثبت', () => {
    expect(SEARCH_GROUP_DEFS.map((d) => d.key)).toEqual(['students', 'tasks', 'sessions', 'docs', 'messages'])
    expect(SEARCH_GROUP_DEFS.map((d) => d.label)).toEqual(['شاگردها', 'تکالیف', 'جلسات', 'دفتر کل', 'پیام‌ها'])
    for (const d of SEARCH_GROUP_DEFS) expect(d.limit).toBeGreaterThan(0)
  })
})

// ————————— ۶) گاردِ مسیرِ /api/search —————————

describe('دور ۸۷ — گاردِ مسیرِ /api/search', () => {
  const route = read('src/app/api/search/route.ts')

  test('دروازهٔ استاد + زمینهٔ نقش — fail-closed', () => {
    expect(route).toContain('const deny = await teacherOnly(request)')
    expect(route).toContain('if (deny) return deny')
    expect(route).toContain('await teacherContext(request)')
  })
  test('مالکیت مثل اینباکسِ چت: استاد فقط شاگردهای خودش؛ owner همه', () => {
    expect(route).toContain("teacher.role === 'owner' ? {} : { OR: [{ teacherId: teacher.id }, { teacherId: null }] }")
  })
  test('عبارتِ نامعتبر = 400 با پیامِ هسته؛ نه کرش', () => {
    expect(route).toContain('searchQueryError(q)')
    expect(route).toContain('status: 400')
  })
  test('پنج شاخهٔ موازی با سقفِ پیش‌برداشت + رتبه‌بندی فقط از هستهٔ خالص', () => {
    expect(route).toContain('Promise.all([')
    expect(route).toContain('db.student.findMany')
    expect(route).toContain('db.task.findMany')
    expect(route).toContain('db.session.findMany')
    expect(route).toContain('db.driveExchange.findMany')
    expect(route).toContain('db.chatMessage.findMany')
    expect(route).toContain('const PRE_TAKE = 200')
    expect(route).toContain('rankGroups(rows, q)')
    // تطبیقِ محلیِ دوباره‌کاری ممنوع — هسته تنها مرجعِ رتبه است
    expect(route).not.toContain('toLowerCase().includes')
  })
  test('دفتر کل در نام فایل و کپشن؛ پیام‌ها در متن/نام فایل', () => {
    expect(route).toContain("label: 'کپشن', value: d.caption")
    expect(route).toContain('m.body || m.fileName')
  })
  test('no-store و errorResponse', () => {
    expect(route).toContain("'Cache-Control': 'no-store, private'")
    expect(route).toContain('return errorResponse(e)')
    expect(route).toContain("export const dynamic = 'force-dynamic'")
  })
})

// ————————— ۷) گاردِ پالت —————————

describe('دور ۸۷ — گاردِ پالتِ global-search-palette', () => {
  const comp = read('src/components/teacher/global-search-palette.tsx')

  test('سرور با debounce + درخواستِ لغوشدنی به /api/search', () => {
    expect(comp).toContain('SERVER_DEBOUNCE_MS = 300')
    expect(comp).toContain('/api/search?q=')
    expect(comp).toContain('AbortController')
  })
  test('fallback محلی از همان هستهٔ خالص — دوباره‌کاریِ تطبیق ممنوع', () => {
    expect(comp).toContain('localGroups(data, trimmed)')
    expect(comp).toContain('searchRows(')
    expect(comp).not.toContain('toLowerCase().includes')
  })
  test('نتیجهٔ تگ‌شده با عبارت؛ بدون setState همگام در اثر (بدون directive سرکوب)', () => {
    expect(comp).toContain('serverState !== null && serverState.q === trimmed')
    expect(comp).not.toContain('set-state-in-effect')
  })
  test('ناوبریِ کیبورد: ↓/↑/Home/End/Enter — بندِ ۸۷', () => {
    expect(comp).toContain("e.key === 'ArrowDown'")
    expect(comp).toContain("e.key === 'ArrowUp'")
    expect(comp).toContain("e.key === 'Home'")
    expect(comp).toContain("e.key === 'End'")
    expect(comp).toContain("e.key === 'Enter'")
  })
  test('دسترس‌پذیریِ listbox/combobox', () => {
    expect(comp).toContain('role="combobox"')
    expect(comp).toContain('role="listbox"')
    expect(comp).toContain('aria-activedescendant')
    expect(comp).toContain('aria-selected={active}')
  })
  test('حواس‌پرتیِ مالکیت: پالت از فایلِ خودش می‌آید و teacher-app فقط سوارش می‌کند', () => {
    const app = read('src/components/teacher/teacher-app.tsx')
    expect(app).toContain("from '@/components/teacher/global-search-palette'")
    // موتورِ محلیِ قدیمی حذف شده — دیگر excerpt/toLowerCaseِ سراسری در app نیست
    expect(app).not.toContain('function excerpt(')
    // Ctrl+K همان دور ۸۱ — سرِ جای خودش
    expect(app).toContain("e.key.toLowerCase() === 'k'")
  })
})
