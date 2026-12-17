'use client'

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Banknote, Calculator, CreditCard, Loader2, Package as PackageIcon, Plus, Receipt,
  Settings2, Trash2, TrendingUp, Wallet, CheckCircle2, XCircle, FileText,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import {useCanWrite, api, toastError } from '@/lib/client'
import { faDigits, jalaliMonthLabel } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import { useConfirmAction, CONFIRM_TEXTS } from '@/components/confirm-action'

/**
 * تب مالی (فاز ۱) — بدهی خودکار، پرداخت‌ها، پکیج‌ها، هزینه‌ها، درآمد ماهانه.
 * همهٔ محاسبات سمت سرور انجام می‌شود؛ اینجا فقط نمایش و فرم‌ها است.
 */

interface FinanceData {
  overview: {
    financeStart: string
    defaultRate: number
    debtThreshold: number
    students: {
      studentId: string
      name: string
      rate: number
      discountPercent: number
      billableCount: number
      billableMinutes: number
      packageCovered: number
      charges: number
      paid: number
      debt: number
      activePackages: { id: string; title: string; sessionsCount: number; usedCount: number; remaining: number; status: string; expiresAt: string | null }[]
    }[]
    totalDebt: number
    totalPaid: number
    monthIncome: number
    monthPaymentCount: number
    monthExpense: number
    netProfit: number
    taughtHours: number
    incomePerHour: number | null
    incomeByMonth: [string, number][]
    expensesByMonth: [string, number][]
    renewalRate: number | null
    churnRate: number
  }
  payments: {
    id: string; studentId: string; studentName: string; amount: number; kind: string
    method: string | null; status: string; source: string; note: string | null
    dueAt: string | null; paidAt: string | null
  }[]
  expenses: { id: string; title: string; amount: number; category: string | null; note: string | null; spentAt: string }[]
}

function toman(n: number): string {
  return faDigits(Math.round(n).toLocaleString('en-US'))
}

function StatCard({ title, value, sub, icon: Icon, tone }: { title: string; value: string; sub?: string; icon: React.ComponentType<{ className?: string }>; tone?: string }) {
  return (
    <Card className="rounded-xl">
      <CardContent className="pt-5 pb-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">{title}</p>
          <Icon className={cn('w-4 h-4', tone || 'text-primary')} />
        </div>
        <p className="text-xl font-extrabold mt-1.5 tracking-tight">{value}</p>
        {sub && <p className="text-[11px] text-muted-foreground mt-1">{sub}</p>}
      </CardContent>
    </Card>
  )
}

/** نمودار ستونی سبک CSS برای درآمد/هزینهٔ ماهانه */
function MonthBars({ income, expenses }: { income: [string, number][]; expenses: [string, number][] }) {
  const months = income.length ? income.map((x) => x[0]) : expenses.map((x) => x[0])
  if (months.length === 0) {
    return (
      <p className="text-center text-sm text-muted-foreground py-10 leading-7">
        هنوز پرداخت یا هزینه‌ای ثبت نشده است.<br />
        با ثبت نخستین پرداخت، نمودار درآمد ماهانه همین‌جا ساخته می‌شود.
      </p>
    )
  }
  const max = Math.max(1, ...income.map((x) => x[1]), ...expenses.map((x) => x[1]))
  const expMap = new Map(expenses)
  return (
    <div className="flex items-end justify-around gap-2 h-40 px-1" dir="ltr">
      {months.map((m) => {
        const inc = income.find((x) => x[0] === m)?.[1] || 0
        const exp = expMap.get(m) || 0
        return (
          <div key={m} className="flex flex-col items-center gap-1 flex-1 min-w-0">
            <div className="flex items-end gap-1 w-full justify-center h-32">
              <div
                className="w-4 max-w-6 rounded-t bg-emerald-500/90 dark:bg-emerald-400/90"
                style={{ height: `${Math.max(2, (inc / max) * 100)}%` }}
                title={`درآمد: ${toman(inc)}`}
              />
              <div
                className="w-4 max-w-6 rounded-t bg-rose-400/80"
                style={{ height: `${Math.max(2, (exp / max) * 100)}%` }}
                title={`هزینه: ${toman(exp)}`}
              />
            </div>
            <span className="text-[10px] text-muted-foreground truncate w-full text-center" dir="rtl">
              {jalaliMonthLabel(m)}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export default function FinanceView() {
  // دور ۳۳ (مرحلهٔ ۳۰) — viewer دکمه‌های مخرب/نوشتن را نمی‌بیند (API از دور ۲۳ بسته است)
  const canWriteUi = useCanWrite()
  const { toast } = useToast()
  const qc = useQueryClient()
  const [payDialog, setPayDialog] = useState<{ studentId: string; name: string } | null>(null)
  const [rateDialog, setRateDialog] = useState<{ studentId: string; name: string; rate: number | null; discount: number | null } | null>(null)
  const [pkgDialog, setPkgDialog] = useState<{ studentId: string; name: string } | null>(null)
  const [expDialog, setExpDialog] = useState(false)
  const [busy, setBusy] = useState(false)

  const { data, isLoading } = useQuery<FinanceData>({
    queryKey: ['finance'],
    queryFn: async () => {
      const r = await fetch('/api/finance')
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'خطا در دریافت دادهٔ مالی')
      return r.json()
    },
    staleTime: 30_000,
  })

  const refresh = () => qc.invalidateQueries({ queryKey: ['finance'] })

  const confirmAct = useConfirmAction()
  const act = async (body: Record<string, unknown>, okMsg?: string) => {
    setBusy(true)
    try {
      await api('/api/finance', { body })
      toast({ title: okMsg || 'ثبت شد' })
      refresh()
      return true
    } catch (e) {
      toast(toastError(e, 'انجام نشد'))
      return false
    } finally {
      setBusy(false)
    }
  }

  const pending = useMemo(() => (data ? data.payments.filter((p) => p.status === 'pending') : []), [data])

  if (isLoading || !data) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    )
  }

  const o = data.overview

  return (
    <div className="space-y-5">
      {/* ——— کارت‌های خلاصه ——— */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <StatCard title="درآمد این ماه" value={`${toman(o.monthIncome)}`} sub={`تومان • ${faDigits(o.monthPaymentCount)} پرداخت`} icon={Wallet} tone="text-emerald-600" />
        <StatCard title="سود خالص ماه" value={`${toman(o.netProfit)}`} sub={`هزینه: ${toman(o.monthExpense)}`} icon={TrendingUp} tone={o.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-500'} />
        <StatCard title="ساعت تدریس ماه" value={faDigits(o.taughtHours)} sub="جلسات برگزار/جبرانی" icon={Calculator} />
        <StatCard title="درآمد ساعتی" value={o.incomePerHour != null ? toman(o.incomePerHour) : '—'} sub="تومان بر ساعت" icon={Banknote} tone="text-sky-600" />
        <StatCard title="مجموع بدهی‌ها" value={toman(o.totalDebt)} sub="تومان" icon={Receipt} tone={o.totalDebt > 0 ? 'text-amber-600' : 'text-emerald-600'} />
        <StatCard title="نرخ تمدید / ریزش" value={`${o.renewalRate != null ? faDigits(o.renewalRate) : '—'}٪ / ${faDigits(o.churnRate)}٪`} sub="پکیج‌ها / شاگردها" icon={PackageIcon} tone="text-violet-600" />
      </div>

      {/* ——— درخواست‌های در انتظار ——— */}
      {pending.length > 0 && (
        <Card className="rounded-xl border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-amber-600" />
              پرداخت‌های در انتظار تایید ({faDigits(pending.length)})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {pending.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-2 text-sm bg-card rounded-lg border px-3 py-2">
                <span className="font-medium">{p.studentName}</span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400">{toman(p.amount)} تومان</span>
                <Badge variant="secondary" className="text-[11px]">{p.source === 'telegram' ? 'از تلگرام' : 'از پنل'}</Badge>
                {p.note && <span className="text-xs text-muted-foreground truncate max-w-56">{p.note}</span>}
                <div className="flex gap-1.5 ms-auto">
                  <Button size="sm" className="h-8 gap-1" disabled={busy}
                    onClick={() => act({ action: 'payment_status', id: p.id, status: 'approved' }, 'پرداخت تایید شد')}>
                    <CheckCircle2 className="w-3.5 h-3.5" /> تایید
                  </Button>
                  <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busy}
                    onClick={() => act({ action: 'payment_status', id: p.id, status: 'rejected' }, 'رد شد')}>
                    <XCircle className="w-3.5 h-3.5" /> رد
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* ——— نمودار ماهانه ——— */}
      <Card className="rounded-xl">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">درآمد (سبز) و هزینه (قرمز) — ماه‌های اخیر</CardTitle>
        </CardHeader>
        <CardContent>
          <MonthBars income={o.incomeByMonth} expenses={o.expensesByMonth} />
        </CardContent>
      </Card>

      <Tabs defaultValue="students" dir="rtl">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="students">بدهی و نرخ شاگردها</TabsTrigger>
          <TabsTrigger value="payments">پرداخت‌ها</TabsTrigger>
          <TabsTrigger value="packages">پکیج‌ها</TabsTrigger>
          <TabsTrigger value="expenses">هزینه‌ها</TabsTrigger>
          <TabsTrigger value="settings">تنظیمات و ماشین‌حساب</TabsTrigger>
        </TabsList>

        {/* ——— جدول بدهی ——— */}
        <TabsContent value="students">
          <Card className="rounded-xl overflow-hidden">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
                      <th className="text-right font-medium p-3">شاگرد</th>
                      <th className="text-center font-medium p-3">نرخ ساعتی</th>
                      <th className="text-center font-medium p-3">جلسات</th>
                      <th className="text-center font-medium p-3">شهریهٔ تولیدشده</th>
                      <th className="text-center font-medium p-3">پرداختی</th>
                      <th className="text-center font-medium p-3">مانده</th>
                      <th className="text-center font-medium p-3">پکیج فعال</th>
                      <th className="text-center font-medium p-3">عملیات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.students.map((s) => (
                      <tr key={s.studentId} className="border-b last:border-0 hover:bg-muted/30">
                        <td className="p-3 font-medium">{s.name}</td>
                        <td className="p-3 text-center">
                          {toman(s.rate)}
                          {s.discountPercent > 0 && <span className="text-[10px] text-emerald-600 block">({faDigits(s.discountPercent)}٪ تخفیف)</span>}
                        </td>
                        <td className="p-3 text-center text-muted-foreground">
                          {faDigits(s.billableCount)}
                          {s.packageCovered > 0 && <span className="text-[10px] block">{faDigits(s.packageCovered)} با پکیج</span>}
                        </td>
                        <td className="p-3 text-center">{toman(s.charges)}</td>
                        <td className="p-3 text-center text-emerald-700 dark:text-emerald-400">{toman(s.paid)}</td>
                        <td className={cn('p-3 text-center font-bold', s.debt > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600')}>
                          {s.debt > 0 ? toman(s.debt) : 'تسویه'}
                        </td>
                        <td className="p-3 text-center text-xs">
                          {s.activePackages.filter((p) => p.status === 'active').length > 0 ? (
                            s.activePackages.filter((p) => p.status === 'active').map((p) => (
                              <span key={p.id} className="block">
                                {p.title}: {faDigits(p.remaining)}/{faDigits(p.sessionsCount)}
                              </span>
                            ))
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="p-3">
                          <div className="flex gap-1 justify-center">
                            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setPayDialog({ studentId: s.studentId, name: s.name })}>پرداخت</Button>
                            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setRateDialog({ studentId: s.studentId, name: s.name, rate: s.rate, discount: s.discountPercent })}>نرخ</Button>
                            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setPkgDialog({ studentId: s.studentId, name: s.name })}>پکیج</Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {o.students.length === 0 && (
                      <tr><td colSpan={8} className="p-6 text-center text-muted-foreground text-sm">هنوز شاگردی نیست</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground mt-2 px-1">
            صورت‌حساب از {new Date(o.financeStart).toLocaleDateString('fa-IR')} شروع شده است؛ جلسات قبلی بدهی تولید نمی‌کنند.
            {o.defaultRate > 0 ? ` نرخ پیش‌فرض: ${toman(o.defaultRate)} تومان.` : ' نرخ پیش‌فرض از تب تنظیمات ثبت نشده.'}
          </p>
        </TabsContent>

        {/* ——— پرداخت‌ها ——— */}
        <TabsContent value="payments">
          <Card className="rounded-xl overflow-hidden">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
                      <th className="text-right font-medium p-3">شاگرد</th>
                      <th className="text-center font-medium p-3">مبلغ (تومان)</th>
                      <th className="text-center font-medium p-3">نوع</th>
                      <th className="text-center font-medium p-3">روش</th>
                      <th className="text-center font-medium p-3">تاریخ</th>
                      <th className="text-center font-medium p-3">وضعیت</th>
                      <th className="text-center font-medium p-3">فاکتور</th>
                      <th className="text-center font-medium p-3"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.payments.slice(0, 60).map((p) => (
                      <tr key={p.id} className="border-b last:border-0 hover:bg-muted/30">
                        <td className="p-3 font-medium">{p.studentName}</td>
                        <td className="p-3 text-center font-bold">{toman(p.amount)}</td>
                        <td className="p-3 text-center text-xs">{p.kind === 'installment' ? 'قسط' : p.kind === 'other' ? 'سایر' : 'شهریه'}</td>
                        <td className="p-3 text-center text-xs">{p.method === 'cash' ? 'نقدی' : p.method === 'card' ? 'کارت' : p.method === 'transfer' ? 'کارت به کارت' : '—'}</td>
                        <td className="p-3 text-center text-xs">
                          {/* دور ۱۵ — تاریخِ واقعی: تاییدشده → پرداخت؛ در انتظار → سررسید؛ ردشده → — */}
                          {p.status === 'approved'
                            ? p.paidAt
                              ? new Date(p.paidAt).toLocaleDateString('fa-IR')
                              : 'تاییدشده'
                            : p.status === 'pending'
                              ? p.dueAt
                                ? `سررسید ${new Date(p.dueAt).toLocaleDateString('fa-IR')}`
                                : 'هنوز نپرداخته'
                              : '—'}
                        </td>
                        <td className="p-3 text-center">
                          <Badge variant={p.status === 'approved' ? 'default' : p.status === 'pending' ? 'secondary' : 'destructive'} className="text-[11px]">
                            {p.status === 'approved' ? 'تاییدشده' : p.status === 'pending' ? 'در انتظار' : 'ردشده'}
                          </Badge>
                        </td>
                        <td className="p-3 text-center">
                          <a href={`/api/finance/invoice/${p.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                            <FileText className="w-3.5 h-3.5" /> رسید
                          </a>
                        </td>
                        <td className="p-3 text-center">
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => canWriteUi && confirmAct({ ...CONFIRM_TEXTS.deletePayment, onOk: () => act({ action: 'delete_payment', id: p.id }, 'حذف شد') })}>
                            <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                    {data.payments.length === 0 && (
                      <tr><td colSpan={8} className="p-6 text-center text-muted-foreground text-sm">هنوز پرداختی ثبت نشده است</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ——— پکیج‌ها ——— */}
        <TabsContent value="packages">
          <div className="space-y-2">
            {o.students.filter((s) => s.activePackages.length > 0).flatMap((s) =>
              s.activePackages.map((p) => (
                <Card key={p.id} className="rounded-xl">
                  <CardContent className="p-3 flex flex-wrap items-center gap-3 text-sm">
                    <PackageIcon className="w-4 h-4 text-violet-600" />
                    <span className="font-medium">{s.name}</span>
                    <span className="text-muted-foreground">{p.title}</span>
                    <Badge variant={p.status === 'active' ? 'default' : 'secondary'} className="text-[11px]">
                      {p.status === 'active' ? `${faDigits(p.remaining)} جلسه مانده` : 'تمام‌شده'}
                    </Badge>
                    <div className="flex-1 min-w-32 h-2 rounded-full bg-muted overflow-hidden">
                      <div className="h-full bg-violet-500" style={{ width: `${Math.min(100, (p.usedCount / p.sessionsCount) * 100)}%` }} />
                    </div>
                    <span className="text-xs text-muted-foreground">{faDigits(p.usedCount)}/{faDigits(p.sessionsCount)}</span>
                    <Button size="sm" variant="ghost" className="h-7 w-7 p-0" disabled={busy}
                      onClick={() => canWriteUi && confirmAct({ ...CONFIRM_TEXTS.deletePackage, onOk: () => act({ action: 'delete_package', id: p.id }, 'پکیج حذف شد') })}>
                      <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                    </Button>
                  </CardContent>
                </Card>
              ))
            )}
            {o.students.every((s) => s.activePackages.length === 0) && (
              <p className="text-sm text-muted-foreground text-center py-8">
                پکیجی ثبت نشده — از جدول «بدهی و نرخ شاگردها» برای هر شاگرد پکیج بساز.
              </p>
            )}
          </div>
        </TabsContent>

        {/* ——— هزینه‌ها ——— */}
        <TabsContent value="expenses">
          <div className="space-y-3">
            <Button size="sm" className="gap-1.5" onClick={() => setExpDialog(true)}>
              <Plus className="w-4 h-4" /> ثبت هزینه
            </Button>
            <Card className="rounded-xl overflow-hidden">
              <CardContent className="p-0">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
                      <th className="text-right font-medium p-3">عنوان</th>
                      <th className="text-center font-medium p-3">مبلغ (تومان)</th>
                      <th className="text-center font-medium p-3">دسته</th>
                      <th className="text-center font-medium p-3">تاریخ</th>
                      <th className="text-center font-medium p-3"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.expenses.map((e) => (
                      <tr key={e.id} className="border-b last:border-0 hover:bg-muted/30">
                        <td className="p-3 font-medium">{e.title}</td>
                        <td className="p-3 text-center text-rose-600 font-bold">{toman(e.amount)}</td>
                        <td className="p-3 text-center text-xs">{e.category || '—'}</td>
                        <td className="p-3 text-center text-xs">{new Date(e.spentAt).toLocaleDateString('fa-IR')}</td>
                        <td className="p-3 text-center">
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => canWriteUi && confirmAct({ ...CONFIRM_TEXTS.deleteExpense, onOk: () => act({ action: 'delete_expense', id: e.id }, 'حذف شد') })}>
                            <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                    {data.expenses.length === 0 && (
                      <tr><td colSpan={5} className="p-6 text-center text-muted-foreground text-sm">هزینه‌ای ثبت نشده است</td></tr>
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* ——— تنظیمات ——— */}
        <TabsContent value="settings">
          <div className="grid md:grid-cols-2 gap-4">
            <SettingsForm defaultRate={o.defaultRate} threshold={o.debtThreshold} busy={busy} act={act} />
            <IncomeCalculator defaultRate={o.defaultRate} />
          </div>
        </TabsContent>
      </Tabs>

      {/* ——— دیالوگ ثبت پرداخت ——— */}
      {payDialog && (
        <PayDialog
          student={payDialog}
          busy={busy}
          onClose={() => setPayDialog(null)}
          onSubmit={async (payload) => {
            const ok = await act({ action: 'add_payment', studentId: payDialog.studentId, ...payload }, 'پرداخت ثبت شد')
            if (ok) setPayDialog(null)
          }}
        />
      )}

      {rateDialog && (
        <RateDialog
          student={rateDialog}
          busy={busy}
          onClose={() => setRateDialog(null)}
          onSubmit={async (payload) => {
            const ok = await act({ action: 'set_student_rate', studentId: rateDialog.studentId, ...payload }, 'نرخ ذخیره شد')
            if (ok) setRateDialog(null)
          }}
        />
      )}

      {pkgDialog && (
        <PackageDialog
          student={pkgDialog}
          busy={busy}
          onClose={() => setPkgDialog(null)}
          onSubmit={async (payload) => {
            const ok = await act({ action: 'add_package', studentId: pkgDialog.studentId, ...payload }, 'پکیج ساخته شد')
            if (ok) setPkgDialog(null)
          }}
        />
      )}

      {expDialog && (
        <ExpenseDialog
          busy={busy}
          onClose={() => setExpDialog(false)}
          onSubmit={async (payload) => {
            const ok = await act({ action: 'add_expense', ...payload }, 'هزینه ثبت شد')
            if (ok) setExpDialog(false)
          }}
        />
      )}
    </div>
  )
}

// ————————— فرم‌های دیالوگ —————————

function PayDialog({ student, busy, onClose, onSubmit }: {
  student: { studentId: string; name: string }
  busy: boolean
  onClose: () => void
  onSubmit: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('cash')
  const [kind, setKind] = useState('tuition')
  const [note, setNote] = useState('')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">ثبت پرداخت — {student.name}</DialogTitle>
          <DialogDescription>مبلغ به تومان</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>مبلغ (تومان)</Label>
            <Input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} placeholder="مثلاً 500000" inputMode="numeric" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>روش</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">نقدی</SelectItem>
                  <SelectItem value="card">کارت‌خوان</SelectItem>
                  <SelectItem value="transfer">کارت به کارت</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>نوع</Label>
              <Select value={kind} onValueChange={setKind}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="tuition">شهریه</SelectItem>
                  <SelectItem value="installment">قسط</SelectItem>
                  <SelectItem value="other">سایر</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>یادداشت</Label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="اختیاری" />
          </div>
          <Button className="w-full gap-1.5" disabled={busy || !amount}
            onClick={() => onSubmit({ amount: Number(amount), method, kind, note })}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Receipt className="w-4 h-4" />} ثبت پرداخت
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function RateDialog({ student, busy, onClose, onSubmit }: {
  student: { studentId: string; name: string; rate: number | null; discount: number | null }
  busy: boolean
  onClose: () => void
  onSubmit: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [rate, setRate] = useState(student.rate != null ? String(student.rate) : '')
  const [discount, setDiscount] = useState(student.discount != null ? String(student.discount) : '')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">نرخ ساعتی — {student.name}</DialogTitle>
          <DialogDescription>خالی بگذاری یعنی نرخ پیش‌فرض کلاس</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>نرخ اختصاصی (تومان بر ساعت)</Label>
            <Input value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" placeholder="مثلاً 250000" />
          </div>
          <div className="space-y-1.5">
            <Label>تخفیف (٪)</Label>
            <Input value={discount} onChange={(e) => setDiscount(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" placeholder="0 تا 100" />
          </div>
          <Button className="w-full" disabled={busy}
            onClick={() => onSubmit({ hourlyRate: rate || null, discountPercent: discount === '' ? null : Number(discount) })}>
            ذخیره
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PackageDialog({ student, busy, onClose, onSubmit }: {
  student: { studentId: string; name: string }
  busy: boolean
  onClose: () => void
  onSubmit: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [sessionsCount, setSessionsCount] = useState('8')
  const [price, setPrice] = useState('')
  const [title, setTitle] = useState('')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">بستهٔ چندجلسه‌ای — {student.name}</DialogTitle>
          <DialogDescription>جلسات زیر پکیج دیگر ساعتی صورت‌حساب نمی‌شوند</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>تعداد جلسه</Label>
              <Input value={sessionsCount} onChange={(e) => setSessionsCount(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
            </div>
            <div className="space-y-1.5">
              <Label>قیمت (تومان)</Label>
              <Input value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" placeholder="اختیاری" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>عنوان</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`مثلاً بستهٔ ${sessionsCount} جلسه‌ای`} />
          </div>
          <Button className="w-full gap-1.5" disabled={busy || !sessionsCount}
            onClick={() => onSubmit({ sessionsCount: Number(sessionsCount), price: Number(price || 0), title: title || undefined })}>
            <PackageIcon className="w-4 h-4" /> ساخت پکیج
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ExpenseDialog({ busy, onClose, onSubmit }: {
  busy: boolean
  onClose: () => void
  onSubmit: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [title, setTitle] = useState('')
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState('other')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">ثبت هزینه</DialogTitle>
          <DialogDescription>هزینه‌ها از درآمد کم می‌شوند و در سود خالص می‌آیند</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>عنوان</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثلاً اجازهٔ اتاق کلاس" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>مبلغ (تومان)</Label>
              <Input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
            </div>
            <div className="space-y-1.5">
              <Label>دسته</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="rent">اجاره</SelectItem>
                  <SelectItem value="transport">ایاب‌ذهاب</SelectItem>
                  <SelectItem value="material">جزوه و کتاب</SelectItem>
                  <SelectItem value="software">نرم‌افزار</SelectItem>
                  <SelectItem value="marketing">تبلیغات</SelectItem>
                  <SelectItem value="other">سایر</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button className="w-full" disabled={busy || !title || !amount}
            onClick={() => onSubmit({ title, amount: Number(amount), category })}>
            ثبت هزینه
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function SettingsForm({ defaultRate, threshold, busy, act }: {
  defaultRate: number
  threshold: number
  busy: boolean
  act: (body: Record<string, unknown>, okMsg?: string) => Promise<boolean>
}) {
  const [rate, setRate] = useState(String(defaultRate || ''))
  const [thr, setThr] = useState(String(threshold))
  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2"><Settings2 className="w-4 h-4" /> تنظیمات صورت‌حساب</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1.5">
          <Label>نرخ ساعتی پیش‌فرض (تومان)</Label>
          <Input value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
          <p className="text-[11px] text-muted-foreground">برای شاگردهایی که نرخ اختصاصی ندارند</p>
        </div>
        <div className="space-y-1.5">
          <Label>حد یادآوری بدهی (تومان)</Label>
          <Input value={thr} onChange={(e) => setThr(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
          <p className="text-[11px] text-muted-foreground">بیش از این مانده → یادآوری خودکار تلگرامی (هفته‌ای یک‌بار)</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => act({ action: 'set_default_rate', rate: Number(rate || 0) }, 'نرخ پیش‌فرض ذخیره شد')}>ذخیرهٔ نرخ</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act({ action: 'set_threshold', threshold: Number(thr || 0) }, 'حد یادآوری ذخیره شد')}>ذخیرهٔ حد</Button>
        </div>
      </CardContent>
    </Card>
  )
}

function IncomeCalculator({ defaultRate }: { defaultRate: number }) {
  const [rate, setRate] = useState(String(defaultRate || '250000'))
  const [hours, setHours] = useState('20')
  const [weeks, setWeeks] = useState('4')
  const r = Number(rate) || 0
  const h = Number(hours) || 0
  const w = Number(weeks) || 0
  const monthly = r * h * w
  return (
    <Card className="rounded-xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm flex items-center gap-2"><Calculator className="w-4 h-4" /> ماشین‌حساب درآمد</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-3 gap-2">
          <div className="space-y-1.5">
            <Label className="text-xs">نرخ (تومان)</Label>
            <Input value={rate} onChange={(e) => setRate(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">ساعت در هفته</Label>
            <Input value={hours} onChange={(e) => setHours(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">هفته در ماه</Label>
            <Input value={weeks} onChange={(e) => setWeeks(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
          </div>
        </div>
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 p-4 text-center">
          <p className="text-xs text-muted-foreground">درآمد ماهانهٔ تقریبی</p>
          <p className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 mt-1">{toman(monthly)} تومان</p>
        </div>
      </CardContent>
    </Card>
  )
}
