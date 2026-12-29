'use client'

import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Loader2, Search } from 'lucide-react'
import { faDigits, formatJalali } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import type { AppData } from '@/lib/types'
import {
  searchQueryError,
  searchRows,
  SEARCH_GROUP_DEFS,
  type SearchRow,
  type SearchGroup,
  type SearchGroupKey,
  type SearchTargetTab,
} from '@/lib/global-search-core'

/**
 * دور ۸۷ — پالتِ جست‌وجوی سراسری (بندِ ۸۶ نقشهٔ راه) — نسخهٔ موتورِ سراسری.
 *
 * نسخهٔ دور ۸۱ فقط روی دادهٔ بارگذاری‌شدهٔ AppData می‌گشت؛ دفتر کل و پیام‌های
 * گفتگو اصلاً در دسترسش نبودند. حالا: تایپ با debounceٔ ۳۰۰ms به
 * /api/search می‌رود (شاگردها، تکالیف، جلسات، دفتر کل، پیام‌ها — همه با
 * دروازهٔ استاد و مالکیتِ شاگردانِ خودش) و اگر شبکه/سرور نبود، بی‌سروصدا
 * به جست‌وجوی محلیِ همان دادهٔ بارگذاری‌شده برمی‌گردد — رتبه‌بندیِ محلی
 * از «همان هستهٔ خالص» سرور می‌آید، پس هر دو مسیر یک‌رفتارند.
 *
 * ساختمانِ بدون setState همگامِ داخلِ اثر: بدنه داخل DialogContent می‌رود و
 * با بستنِ دیالوگ unmount می‌شود (ریستِ طبیعی، بدون اثرِ ریست)؛ نتیجهٔ سرور
 * با عبارتِ خودش تگ می‌شود و واژهٔ تازه خودبه‌خود به fallback محلی
 * برمی‌گردد؛ نشانگرِ فعال با clamp مشتق می‌شود. هیچ directiveِ سرکوبی لازم
 * نیست — setState فقط از مسیرهای async (تایمر/پاسخ/شکست) می‌گذرد.
 *
 * بندِ ۸۷ نقشهٔ راه (میان‌برهای صفحه‌کلید) — ناوبریِ کامل: ↓/↑ بین نتایج،
 * Home/End سر و ته، Enter پرش به نتیجهٔ فعال، Esc بستن. Ctrl+K بازکردن،
 * همان دور ۸۱، سرِ جای خودش در teacher-app است.
 */

interface SearchHit {
  id: string
  title: string
  sub: string | null
  at: string | null
  context: string | null
  group: SearchGroupKey
  tab: SearchTargetTab
}

interface SearchResponse {
  ok: boolean
  q: string
  total: number
  groups: SearchGroup[]
}

/** سقفِ هر گروه در جست‌وجوی محلیِ fallback */
const LOCAL_GROUP_LIMIT = 8
/** تأخیرِ debounce برای درخواستِ سرور */
const SERVER_DEBOUNCE_MS = 300

/** ردیف‌های قابل‌جست‌وجوی محلی از AppData (همان فیلدهای مسیرِ سرور) */
function localRows(data: AppData): SearchRow[] {
  const rows: SearchRow[] = []
  for (const s of data.students) {
    rows.push({
      id: s.id,
      title: s.name,
      sub: s.level,
      fields: [
        { label: 'نام', value: s.name },
        { label: 'ایمیل', value: s.email },
        { label: 'سطح', value: s.level },
        { label: 'یادداشت', value: s.notes },
      ],
      group: 'students',
      tab: 'students',
    })
  }
  for (const t of data.tasks) {
    rows.push({
      id: t.id,
      title: t.title,
      sub: t.studentName,
      fields: [
        { label: 'عنوان', value: t.title },
        { label: 'آیتم‌ها', value: t.items.length ? t.items.map((i) => i.text).join('، ') : null },
      ],
      group: 'tasks',
      tab: 'tasks',
    })
  }
  for (const s of data.sessions) {
    rows.push({
      id: s.id,
      title: s.topics.slice(0, 60),
      sub: s.studentName,
      at: s.date,
      fields: [
        { label: 'موضوعات', value: s.topics },
        { label: 'یادداشت', value: s.notes },
      ],
      group: 'sessions',
      tab: 'students',
    })
  }
  return rows
}

/** fallback محلی — همان هستهٔ خالص، همان رفتارِ سرور */
function localGroups(data: AppData | null, q: string): SearchGroup[] {
  if (!data || searchQueryError(q)) return []
  const rows = localRows(data)
  const defs = [
    { key: 'students' as const, label: 'شاگردها', limit: LOCAL_GROUP_LIMIT },
    { key: 'tasks' as const, label: 'تکالیف', limit: LOCAL_GROUP_LIMIT },
    { key: 'sessions' as const, label: 'جلسات', limit: LOCAL_GROUP_LIMIT },
  ]
  const groups: SearchGroup[] = defs.map((d) => ({
    key: d.key,
    label: d.label,
    hits: searchRows(
      rows.filter((r) => r.group === d.key),
      q,
      d.limit,
    ),
  }))
  return groups.filter((g) => g.hits.length > 0)
}

function HitRow({
  hit,
  active,
  index,
  onPick,
  onHover,
}: {
  hit: SearchHit
  active: boolean
  index: number
  onPick: (hit: SearchHit) => void
  onHover: (index: number) => void
}) {
  return (
    <button
      type="button"
      id={`gs-hit-${index}`}
      role="option"
      aria-selected={active}
      onClick={() => onPick(hit)}
      onMouseEnter={() => onHover(index)}
      className={cn(
        'w-full text-right rounded-lg px-2.5 py-2 transition-colors flex items-center gap-2',
        active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent hover:text-accent-foreground',
      )}
    >
      <span className="text-sm font-medium truncate max-w-40 shrink-0">{hit.title}</span>
      {hit.sub && <span className="text-xs text-muted-foreground truncate">{hit.sub}</span>}
      {hit.at && (
        <span className="text-[10px] text-muted-foreground shrink-0" dir="ltr">
          {formatJalali(hit.at)}
        </span>
      )}
      {hit.context && (
        <Badge variant="secondary" className="font-normal text-[11px] max-w-52 truncate ml-auto shrink-0" title={hit.context}>
          {hit.context}
        </Badge>
      )}
    </button>
  )
}

/** بدنهٔ پالت — داخل DialogContent؛ با بستنِ دیالوگ unmount و ریستِ طبیعی */
function PaletteBody({
  data,
  onNavigate,
  onClose,
}: {
  data: AppData | null
  onNavigate: (tab: SearchTargetTab) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  /** نتیجهٔ سرور همیشه با عبارتِ خودش تگ می‌شود — واژهٔ تازه = نامعتبر */
  const [serverState, setServerState] = useState<{ q: string; groups: SearchGroup[] } | null>(null)
  /** آخرین عبارتی که سرور رویش شکست خورد — فقط برای پیامِ footer */
  const [failedQ, setFailedQ] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const trimmed = query.trim()
  const qError = trimmed ? searchQueryError(trimmed) : null
  const ready = Boolean(trimmed) && !qError

  const fallback = useMemo(() => localGroups(data, trimmed), [data, trimmed])
  const serverFresh = serverState !== null && serverState.q === trimmed && ready
  const groups = serverFresh ? serverState!.groups : fallback

  // فهرستِ مسطح برای ناوبریِ کیبورد؛ نشانگرِ فعال با clamp مشتق می‌شود
  const flat = useMemo(() => groups.flatMap((g) => g.hits), [groups])
  const activeIdx = flat.length === 0 ? 0 : Math.min(active, flat.length - 1)

  // ——— سرور با debounce؛ شکست → fallback محلی ———
  // هیچ setState همگامِ داخلِ اثر نیست: تایمر/پاسخ/شکست همگی asyncاند و
  // قانونِ مربوطه بی‌نیاز به directive سرکوب رعایت می‌شود.
  useEffect(() => {
    if (!ready) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      setLoading(true)
      fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, { signal: ctrl.signal, cache: 'no-store' })
        .then((r) => r.json())
        .then((j: SearchResponse) => {
          if (j && j.ok) {
            setServerState({ q: j.q ?? trimmed, groups: j.groups.filter((g) => g.hits.length > 0) })
            setFailedQ(null)
          } else {
            setFailedQ(trimmed)
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setFailedQ(trimmed)
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false)
        })
    }, SERVER_DEBOUNCE_MS)
    return () => {
      ctrl.abort()
      clearTimeout(timer)
    }
  }, [trimmed, ready])

  const pick = (hit: SearchHit) => {
    onClose()
    onNavigate(hit.tab)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => (flat.length === 0 ? 0 : (Math.min(a, flat.length - 1) + 1) % flat.length))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => (flat.length === 0 ? 0 : (Math.min(a, flat.length - 1) - 1 + flat.length) % flat.length))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setActive(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setActive(Math.max(0, flat.length - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const hit = flat[activeIdx]
      if (hit) pick(hit)
    }
  }

  const total = flat.length
  const serverFailedNow = failedQ === trimmed
  let flatIdx = -1

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-base flex items-center gap-1.5">
          <Search className="w-4 h-4 text-primary" />
          جست‌وجوی سراسری
        </DialogTitle>
        <DialogDescription>
          در شاگردها، تکالیف، جلسات، دفتر کل و پیام‌ها — ↓/↑ ناوبری، Enter پرش
        </DialogDescription>
      </DialogHeader>
      <div className="relative">
        <Input
          ref={inputRef}
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="جست‌وجو… (حداقل ۲ نویسه)"
          aria-label="عبارتِ جست‌وجوی سراسری"
          aria-controls="gs-results"
          aria-activedescendant={total > 0 ? `gs-hit-${activeIdx}` : undefined}
          role="combobox"
          aria-expanded={total > 0}
          aria-autocomplete="list"
        />
        {loading && (
          <Loader2 className="w-4 h-4 animate-spin text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
        )}
      </div>
      <div id="gs-results" role="listbox" aria-label="نتایجِ جست‌وجو" className="max-h-80 overflow-y-auto space-y-3">
        {!trimmed && (
          <p className="text-sm text-muted-foreground text-center py-6">
            نام شاگرد، عنوان تکلیف، موضوع جلسه، نام فایلِ دفتر کل یا متن پیام را بنویس…
          </p>
        )}
        {trimmed && qError && (
          <p className="text-sm text-muted-foreground text-center py-6">{qError}</p>
        )}
        {trimmed && ready && total === 0 && (
          <p className="text-sm text-muted-foreground text-center py-6">
            {serverFailedNow ? 'سرور پاسخ نداد — جست‌وجوی محلی: نتیجه‌ای پیدا نشد' : 'نتیجه‌ای پیدا نشد'}
          </p>
        )}
        {groups.map((g) => {
          const rendered = g.hits.map((h) => {
            flatIdx++
            const i = flatIdx
            return <HitRow key={h.id} hit={h} active={i === activeIdx} index={i} onPick={pick} onHover={setActive} />
          })
          return (
            <div key={g.key} className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground px-2.5">
                {g.label} <span className="opacity-70">({faDigits(g.hits.length)})</span>
              </p>
              {rendered}
            </div>
          )
        })}
      </div>
      <p className="text-[10px] text-muted-foreground text-center">
        {serverFailedNow
          ? 'اتصالِ سرور نشد — همین حالا روی دادهٔ بارگذاری‌شده جست‌وجو می‌کنیم'
          : `${faDigits(SEARCH_GROUP_DEFS.length)} شاخه: شاگردان · تکالیف · جلسات · دفتر کل · پیام‌ها`}
      </p>
    </>
  )
}

function GlobalSearch({
  open,
  onOpenChange,
  data,
  onNavigate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  data: AppData | null
  onNavigate: (tab: SearchTargetTab) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="top-24 translate-y-0 sm:max-w-xl gap-3">
        <PaletteBody data={data} onNavigate={onNavigate} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

export { GlobalSearch }
export default memo(GlobalSearch)
