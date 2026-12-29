'use client'

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookMarked, Brain, Download, FileSpreadsheet, GraduationCap, Loader2, Pencil, Plus,
  Sparkles, Trash2, XCircle, CheckCircle2, ListChecks, Upload,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import {useCanWrite, api, toastError } from '@/lib/client'
import { faDigits } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import { useConfirmAction, CONFIRM_TEXTS } from '@/components/confirm-action'

/**
 * تب آزمون‌ها (فاز ۲) — بانک سؤال، ساخت آزمون، تلاش‌ها و دفتر نمرات.
 */

interface QuestionRow {
  id: string
  category: string
  level: string | null
  type: string
  typeLabel: string
  text: string
  options: string[] | null
  answer: string | null
  explanation: string | null
  tags: string | null
}
interface QuestionData { questions: QuestionRow[]; byCategory: Record<string, number>; total: number }
interface ExamRow {
  id: string; title: string; kind: string; kindLabel: string; level: string | null
  status: string; studentId: string | null; studentName: string | null
  durationMin: number | null; shuffle: boolean; showAnswers: boolean
  questionCount: number; attemptCount: number; token: string
  attempts: { id: string; studentName: string; score: number | null; autoScore: number | null; suggestedLevel: string | null; feedback: string | null; finishedAt: string | null }[]
}
interface ExamData { students: { id: string; name: string }[]; questionCount: number; exams: ExamRow[] }
interface GradeData {
  students: { id: string; name: string }[]
  grades: { id: string; studentId: string; studentName: string; title: string; score: number; maxScore: number; kind: string; kindLabel: string; note: string | null; at: string }[]
}

const CATEGORY_LABELS: Record<string, string> = {
  vocab: 'واژگان', grammar: 'گرامر', listening: 'شنیداری', reading: 'خواندن',
  placement: 'تعیین سطح', culture: 'فرهنگ', mixed: 'ترکیبی',
}
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']

export default function ExamsView() {
  // دور ۳۳ (مرحلهٔ ۳۰) — viewer دکمه‌های مخرب/نوشتن را نمی‌بیند
  const canWriteUi = useCanWrite()
  const { toast } = useToast()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)

  const questions = useQuery<QuestionData>({
    queryKey: ['questions'],
    queryFn: async () => (await fetch('/api/questions')).json(),
  })
  const exams = useQuery<ExamData>({
    queryKey: ['exams'],
    queryFn: async () => (await fetch('/api/exams')).json(),
  })
  const grades = useQuery<GradeData>({
    queryKey: ['grades'],
    queryFn: async () => (await fetch('/api/grades')).json(),
  })

  const [qDialog, setQDialog] = useState<QuestionRow | 'new' | null>(null)
  const [examDialog, setExamDialog] = useState(false)
  const [gradeDialog, setGradeDialog] = useState(false)
  const [aiDialog, setAiDialog] = useState(false)
  // نسخهٔ ۳۲ — ایمپورت از خروجی سایر هوش‌های مصنوعی (ChatGPT و…)
  const [importDialog, setImportDialog] = useState(false)
  const [examImportDialog, setExamImportDialog] = useState(false)
  const [gradeAttempt, setGradeAttempt] = useState<ExamRow['attempts'][number] | null>(null)

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['questions'] })
    qc.invalidateQueries({ queryKey: ['exams'] })
    qc.invalidateQueries({ queryKey: ['grades'] })
  }

  const confirmAct = useConfirmAction()
  const act = async (url: string, body: Record<string, unknown>, okMsg?: string) => {
    setBusy(true)
    try {
      // دور ۸۴ — گزارشِ غنی‌تر: سؤالِ تازه/ارجاع به موجود/تکراریِ ردشده
      const r = await api<{ created?: number; createdQuestions?: number; reusedQuestions?: number; skippedDuplicates?: number; appliedNote?: string }>(url, { body })
      const note = [
        r.created ? `${faDigits(r.created)} مورد ساخته شد` : null,
        r.createdQuestions ? `${faDigits(r.createdQuestions)} سؤالِ تازه • ${faDigits(r.reusedQuestions || 0)} ارجاع به موجود` : null,
        r.skippedDuplicates ? `${faDigits(r.skippedDuplicates)} تکراریِ ردشده` : null,
        r.appliedNote,
      ].filter(Boolean).join(' • ')
      toast({ title: okMsg || 'ثبت شد', ...(note ? { description: note } : {}) })
      refresh()
      return true
    } catch (e) {
      toast(toastError(e, 'انجام نشد'))
      return false
    } finally {
      setBusy(false)
    }
  }

  const openExams = useMemo(() => (exams.data?.exams || []).filter((e) => e.status === 'open'), [exams.data])

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="rounded-xl"><CardContent className="pt-5 pb-4">
          <p className="text-xs text-muted-foreground">سؤال‌های بانک</p>
          <p className="text-xl font-extrabold mt-1">{faDigits(questions.data?.total ?? 0)}</p>
        </CardContent></Card>
        <Card className="rounded-xl"><CardContent className="pt-5 pb-4">
          <p className="text-xs text-muted-foreground">آزمون‌های باز</p>
          <p className="text-xl font-extrabold mt-1 text-emerald-600">{faDigits(openExams.length)}</p>
        </CardContent></Card>
        <Card className="rounded-xl"><CardContent className="pt-5 pb-4">
          <p className="text-xs text-muted-foreground">کل آزمون‌ها</p>
          <p className="text-xl font-extrabold mt-1">{faDigits(exams.data?.exams.length ?? 0)}</p>
        </CardContent></Card>
        <Card className="rounded-xl"><CardContent className="pt-5 pb-4">
          <p className="text-xs text-muted-foreground">نمرات ثبت‌شده</p>
          <p className="text-xl font-extrabold mt-1">{faDigits(grades.data?.grades.length ?? 0)}</p>
        </CardContent></Card>
      </div>

      <Tabs defaultValue="exams" dir="rtl">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="exams">آزمون‌ها</TabsTrigger>
          <TabsTrigger value="bank">بانک سؤال</TabsTrigger>
          <TabsTrigger value="grades">دفتر نمرات</TabsTrigger>
        </TabsList>

        {/* ——— آزمون‌ها ——— */}
        <TabsContent value="exams" className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="gap-1.5" onClick={() => setExamDialog(true)}>
              <Plus className="w-4 h-4" /> آزمون جدید
            </Button>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAiDialog(true)}>
              <Sparkles className="w-4 h-4 text-violet-600" /> ساخت سؤال با AI
            </Button>
            {/* دور ۸۴ — ورودِ آزمون از فایلِ خروجیِ دفتر کلاس */}
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setExamImportDialog(true)}>
              <Upload className="w-4 h-4 text-sky-600" /> ورود آزمون (JSON)
            </Button>
          </div>
          {(exams.data?.exams || []).map((e) => (
            <Card key={e.id} className="rounded-xl">
              <CardContent className="p-4 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-primary" />
                  <span className="font-bold text-sm">{e.title}</span>
                  <Badge variant="secondary" className="text-[11px]">{e.kindLabel}</Badge>
                  {e.level && <Badge variant="outline" className="text-[11px]">{e.level}</Badge>}
                  <Badge variant={e.status === 'open' ? 'default' : 'outline'} className={cn('text-[11px]', e.status === 'open' && 'bg-emerald-600')}>
                    {e.status === 'open' ? 'باز' : e.status === 'draft' ? 'پیش‌نویس' : 'بسته'}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {faDigits(e.questionCount)} سؤال{e.durationMin ? ` • ${faDigits(e.durationMin)} دقیقه` : ''} • {faDigits(e.attemptCount)} تلاش
                  </span>
                  {e.studentName && <Badge variant="outline" className="text-[11px]">{e.studentName}</Badge>}
                  <div className="flex gap-1 ms-auto">
                    {/* دور ۸۴ — خروجیِ قابل‌حملِ آزمون (فراداده + snapshot سؤال‌ها با پاسخ‌ها) */}
                    <Button size="sm" variant="outline" className="h-8 w-8 p-0" title="خروجی آزمون (JSON)" onClick={() => window.open(`/api/exams?export=${e.id}`, '_blank')}>
                      <Download className="w-3.5 h-3.5" />
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 text-xs"
                      onClick={() => act('/api/exams', { action: 'set_status', id: e.id, status: e.status === 'open' ? 'closed' : 'open' }, e.status === 'open' ? 'آزمون بسته شد' : 'آزمون باز شد')}>
                      {e.status === 'open' ? <><XCircle className="w-3.5 h-3.5" /> بستن</> : <><CheckCircle2 className="w-3.5 h-3.5" /> بازکردن</>}
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => canWriteUi && confirmAct({ ...CONFIRM_TEXTS.deleteExam, onOk: () => act('/api/exams', { action: 'delete', id: e.id }, 'حذف شد') })}>
                      <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                    </Button>
                  </div>
                </div>
                {e.attempts.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {e.attempts.map((a) => (
                      <button
                        key={a.id}
                        onClick={() => setGradeAttempt(a)}
                        className="text-xs rounded-lg border px-2.5 py-1.5 hover:bg-accent transition-colors flex items-center gap-1.5"
                        title={a.finishedAt ? 'برای ثبت نمرهٔ نهایی کلیک کن' : 'ناتمام'}
                      >
                        <span className="font-medium">{a.studentName}</span>
                        {a.score != null ? (
                          <Badge className="text-[10px] h-5" variant={a.score >= 70 ? 'default' : 'destructive'}>{faDigits(a.score)}/۱۰۰</Badge>
                        ) : (
                          <Badge variant="secondary" className="text-[10px] h-5">ناتمام</Badge>
                        )}
                        {a.suggestedLevel && <Badge variant="outline" className="text-[10px] h-5">سطح {a.suggestedLevel}</Badge>}
                      </button>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
          {exams.data?.exams.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-8">هنوز آزمونی ساخته نشده — اول چند سؤال به بانک اضافه کن.</p>
          )}
        </TabsContent>

        {/* ——— بانک سؤال ——— */}
        <TabsContent value="bank" className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="gap-1.5" onClick={() => setQDialog('new')}>
              <Plus className="w-4 h-4" /> سؤال جدید
            </Button>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAiDialog(true)}>
              <Sparkles className="w-4 h-4 text-violet-600" /> ساخت با AI
            </Button>
            {/* نسخهٔ ۳۲ — آزمون‌هایی که از AIهای دیگر گرفتی را همین‌جا بریز بانک */}
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setImportDialog(true)}>
              <Download className="w-4 h-4 text-emerald-600" /> ایمپورت از AI دیگر
            </Button>
            {/* دور ۸۴ — خروجیِ قابل‌حملِ بانک (پشتیبان/انتقال بین حساب‌ها) */}
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => window.open('/api/questions?export=1', '_blank')}>
              <Download className="w-4 h-4 text-sky-600" /> خروجی بانک (JSON)
            </Button>
          </div>
          {(questions.data?.questions || []).slice(0, 100).map((q) => (
            <Card key={q.id} className="rounded-xl">
              <CardContent className="p-3 flex flex-wrap items-center gap-2 text-sm">
                <BookMarked className="w-4 h-4 text-primary shrink-0" />
                <Badge variant="secondary" className="text-[10px] shrink-0">{CATEGORY_LABELS[q.category] || q.category}</Badge>
                {q.level && <Badge variant="outline" className="text-[10px] shrink-0">{q.level}</Badge>}
                <Badge variant="outline" className="text-[10px] shrink-0">{q.typeLabel}</Badge>
                <span className="flex-1 min-w-40 truncate">{q.text}</span>
                <div className="flex gap-1 shrink-0">
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => setQDialog(q)}>
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => canWriteUi && confirmAct({ ...CONFIRM_TEXTS.deleteQuestion, onOk: () => act('/api/questions', { action: 'delete', id: q.id }, 'حذف شد') })}>
                    <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
          {questions.data?.questions.length === 0 && (
            <p className="text-sm text-muted-foreground text-center py-8">بانک خالی است — دستی اضافه کن یا با AI بساز.</p>
          )}
        </TabsContent>

        {/* ——— نمرات ——— */}
        <TabsContent value="grades" className="space-y-3">
          <div className="flex flex-wrap gap-2 items-center">
            <Button size="sm" className="gap-1.5" onClick={() => setGradeDialog(true)}>
              <Plus className="w-4 h-4" /> ثبت نمرهٔ دستی
            </Button>
            {(grades.data?.students || []).length > 0 && (
              <Select>
                <SelectTrigger className="w-56 h-9 text-sm"><SelectValue placeholder="کارنامهٔ چاپی شاگرد را با انتخابش باز کن" /></SelectTrigger>
                <SelectContent>
                  {grades.data!.students.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      <a href={`/api/report-card?studentId=${s.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5">
                        <FileSpreadsheet className="w-3.5 h-3.5" /> کارنامهٔ {s.name}
                      </a>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <Card className="rounded-xl overflow-hidden">
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
                      <th className="text-right font-medium p-3">شاگرد</th>
                      <th className="text-right font-medium p-3">عنوان</th>
                      <th className="text-center font-medium p-3">نوع</th>
                      <th className="text-center font-medium p-3">نمره</th>
                      <th className="text-center font-medium p-3">تاریخ</th>
                      <th className="text-center font-medium p-3"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(grades.data?.grades || []).map((g) => (
                      <tr key={g.id} className="border-b last:border-0 hover:bg-muted/30">
                        <td className="p-3 font-medium">{g.studentName}</td>
                        <td className="p-3">{g.title}</td>
                        <td className="p-3 text-center text-xs">{g.kindLabel}</td>
                        <td className="p-3 text-center font-bold">
                          {g.maxScore > 0
                            ? `${faDigits(((g.score / g.maxScore) * 20).toFixed(1).replace('.', '٫'))} `
                            : '— '}
                          <span className="text-xs text-muted-foreground">از ۲۰</span>
                        </td>
                        <td className="p-3 text-center text-xs">{new Date(g.at).toLocaleDateString('fa-IR')}</td>
                        <td className="p-3 text-center">
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => canWriteUi && confirmAct({ ...CONFIRM_TEXTS.deleteGrade, onOk: () => act('/api/grades', { action: 'delete', id: g.id }, 'حذف شد') })}>
                            <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                    {grades.data?.grades.length === 0 && (
                      <tr><td colSpan={6} className="p-6 text-center text-muted-foreground text-sm">نمره‌ای ثبت نشده — نمرهٔ آزمون‌ها خودکار ثبت می‌شود</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* ——— دیالوگ‌ها ——— */}
      {qDialog && (
        <QuestionDialog
          initial={qDialog === 'new' ? null : qDialog}
          busy={busy}
          onClose={() => setQDialog(null)}
          onSubmit={async (payload) => {
            const ok = await act('/api/questions', { action: qDialog === 'new' ? 'add' : 'update', ...(qDialog !== 'new' ? { id: qDialog.id } : {}), ...payload }, 'سؤال ذخیره شد')
            if (ok) setQDialog(null)
          }}
        />
      )}

      {examDialog && (
        <ExamDialog
          questions={questions.data?.questions || []}
          students={exams.data?.students || []}
          busy={busy}
          onClose={() => setExamDialog(false)}
          onSubmit={async (payload) => {
            const ok = await act('/api/exams', { action: 'add', ...payload }, 'آزمون ساخته شد')
            if (ok) setExamDialog(false)
          }}
        />
      )}

      {gradeDialog && (
        <GradeDialog
          students={grades.data?.students || []}
          busy={busy}
          onClose={() => setGradeDialog(false)}
          onSubmit={async (payload) => {
            const ok = await act('/api/grades', { action: 'add', ...payload }, 'نمره ثبت شد')
            if (ok) setGradeDialog(false)
          }}
        />
      )}

      {importDialog && (
        <ImportQuestionsDialog
          busy={busy}
          onClose={() => setImportDialog(false)}
          onImported={() => {
            setImportDialog(false)
            refresh()
          }}
        />
      )}
      {examImportDialog && (
        <ExamImportDialog
          busy={busy}
          onClose={() => setExamImportDialog(false)}
          onImported={() => {
            setExamImportDialog(false)
            refresh()
          }}
        />
      )}
      {aiDialog && (
        <AIQuestionsDialog
          busy={busy}
          onClose={() => setAiDialog(false)}
          onGenerate={async (payload) => {
            try {
              setBusy(true)
              const r = await api<{ output: string; appliedNote?: string }>('/api/ai', { body: { action: 'generate', kind: 'exam_gen', ...payload } })
              toast({ title: 'سؤال‌ها ساخته شد', description: r.appliedNote || 'پاسخ در تب دستیار AI هم هست — برای افزودن به بانک، از صف بازبینی تأییدش کن' })
              refresh()
              qc.invalidateQueries({ queryKey: ['ai-jobs'] })
              setAiDialog(false)
            } catch (e) {
              toast(toastError(e, 'تولید نشد'))
            } finally {
              setBusy(false)
            }
          }}
        />
      )}
      {gradeAttempt && (
        <AttemptGradeDialog
          attempt={gradeAttempt}
          busy={busy}
          onClose={() => setGradeAttempt(null)}
          onSubmit={async (payload) => {
            const ok = await act('/api/exams', { action: 'grade_attempt', id: gradeAttempt.id, ...payload }, 'نمره ثبت شد')
            if (ok) setGradeAttempt(null)
          }}
        />
      )}
    </div>
  )
}

function ImportQuestionsDialog({ busy, onClose, onImported }: { busy: boolean; onClose: () => void; onImported: () => void }) {
  const { toast } = useToast()
  const [raw, setRaw] = useState('')
  const [category, setCategory] = useState('mixed')
  const [level, setLevel] = useState('')
  const [sending, setSending] = useState(false)
  const [parsed, setParsed] = useState<ParsedQuestion[] | null>(null)

  const doParse = () => setParsed(parseAIQuestions(raw))

  // اپدیت فوق‌سنگین — بارگذاری فایل CSV بانک سؤال: محتوا در همان جعبهٔ متن
  // می‌نشیند و همان مسیر تحلیل/پیش‌نمایش/اعتبارسنجی bulk_add را طی می‌کند
  const onCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try {
      const txt = (await f.text()).replace(/^\uFEFF/, '')
      setRaw(txt)
      setParsed(null)
    } catch {
      toastError('خواندن فایل ناموفق بود')
    }
  }

  const doImport = async () => {
    if (!parsed || parsed.length === 0) return
    setSending(true)
    try {
      const r = await fetch('/api/questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'bulk_add',
          items: parsed.map((q) => ({ ...q, category, level: level || undefined })),
        }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'ایمپورت ناموفق بود')
      toast({ title: `${faDigits(j.created)} سؤال به بانک افزوده شد ✅` })
      setRaw('')
      setParsed(null)
      onImported()
    } catch (e) {
      toastError((e as Error).message)
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Download className="w-4 h-4 text-emerald-600" /> ایمپورت سؤال از AI دیگر</DialogTitle>
          <DialogDescription>
            خروجی ChatGPT/Claude/Gemini را بچسبان (JSON یا متن شماره‌دار با «Answer: b») — یا فایل CSV بانک سؤال را بارگذاری کن.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <textarea
            dir="auto"
            rows={8}
            value={raw}
            onChange={(e) => { setRaw(e.target.value); setParsed(null) }}
            placeholder={'مثال JSON:\n[ {"text": "¿Cómo estás?", "options": ["Bien", "Malo"], "answer": "Bien"} ]\n\nمثال متن:\n1. سؤال؟\na) گزینه\nb) گزینه\nAnswer: a\n\nمثال CSV (سرستون اجباری):\ntext,options,answer,type\n"¿Cómo estás?","Bien|Malo",1,mc'}
            maxLength={20000}
            className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-xs font-mono leading-6"
          />
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-input px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              فایل CSV
              <input type="file" accept=".csv,text/csv,text/plain" className="hidden" onChange={onCsvFile} />
            </label>
            <span className="text-[11px] text-muted-foreground">
              سرستون: <code dir="ltr">text,options,answer,type</code> — گزینه‌ها با <code>|</code>
            </span>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="w-32 h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <SelectItem key={k} value={k} className="text-xs">{v}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={level} onValueChange={setLevel}>
              <SelectTrigger className="w-24 h-8 text-xs"><SelectValue placeholder="سطح" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none" className="text-xs">بدون سطح</SelectItem>
                {LEVELS.map((l) => (
                  <SelectItem key={l} value={l} className="text-xs">{l}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" disabled={!raw.trim() || sending} onClick={doParse}>تحلیل</Button>
          </div>
          {parsed && (
            <div className="space-y-1.5">
              {parsed.length === 0 && <p className="text-xs text-destructive">هیچ سؤالی پیدا نشد — فرمت را بررسی کن (JSON یا سؤال شماره‌دار با گزینه‌ها و Answer).</p>}
              {parsed.slice(0, 12).map((q, i) => (
                <div key={i} className="rounded-lg border px-3 py-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Badge variant="outline" className="text-[10px]">{TYPE_LABEL_FA[q.type]}</Badge>
                    <span className="text-xs">{q.text.slice(0, 90)}</span>
                  </div>
                  {q.options && (
                    <p className="text-[11px] text-muted-foreground mt-1">{q.options.map((o, oi) => `${String.fromCharCode(97 + oi)}) ${o}`.slice(0, 20)).join(' · ')}</p>
                  )}
                  {q.answer != null && <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">پاسخ: {q.type === 'mc' && q.options ? String.fromCharCode(97 + Number(q.answer)) + ') ' + q.options[Number(q.answer)] : q.answer}</p>}
                </div>
              ))}
              {parsed.length > 12 && <p className="text-[11px] text-muted-foreground">… و {faDigits(parsed.length - 12)} سؤال دیگر</p>}
            </div>
          )}
          <Button className="w-full" disabled={sending || !parsed || parsed.length === 0} onClick={doImport}>
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            ثبت {parsed ? faDigits(parsed.length) : ''} سؤال در بانک
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ————————— دیالوگ سؤال —————————

function QuestionDialog({ initial, busy, onClose, onSubmit }: {
  initial: QuestionRow | null
  busy: boolean
  onClose: () => void
  onSubmit: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [category, setCategory] = useState(initial?.category || 'grammar')
  const [level, setLevel] = useState(initial?.level || 'A2')
  const [type, setType] = useState(initial?.type || 'mc')
  const [text, setText] = useState(initial?.text || '')
  const [options, setOptions] = useState((initial?.options || ['', '', '', '']).join('\n'))
  const [answer, setAnswer] = useState(initial?.answer || '')
  const [explanation, setExplanation] = useState(initial?.explanation || '')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base">{initial ? 'ویرایش سؤال' : 'سؤال جدید'}</DialogTitle>
        </DialogHeader>
        <ScrollArea className="max-h-[65vh] px-1">
          <div className="space-y-3 pe-1">
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1.5">
                <Label className="text-xs">دسته</Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">سطح</Label>
                <Select value={level} onValueChange={setLevel}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {LEVELS.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">نوع</Label>
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mc">چندگزینه‌ای</SelectItem>
                    <SelectItem value="tf">درست/غلط</SelectItem>
                    <SelectItem value="blank">جای خالی</SelectItem>
                    <SelectItem value="open">تشریحی</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>متن سؤال (اسپانیایی)</Label>
              <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="¿Cómo estás?" autoFocus />
            </div>
            {type === 'mc' && (
              <div className="space-y-1.5">
                <Label>گزینه‌ها — هر خط یک گزینه</Label>
                <textarea
                  className="flex min-h-24 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                  value={options} onChange={(e) => setOptions(e.target.value)}
                  placeholder={'Bien, gracias\nMuy bien\nAsí así\nMal'}
                  maxLength={1000}
                  dir="auto"
                />
              </div>
            )}
            {type !== 'open' && (
              <div className="space-y-1.5">
                <Label>{type === 'mc' ? 'شمارهٔ گزینهٔ درست (از ۰)' : type === 'tf' ? 'درست یا غلط' : 'پاسخ درست'}</Label>
                {type === 'tf' ? (
                  <Select value={answer || 'درست'} onValueChange={setAnswer}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="درست">درست</SelectItem><SelectItem value="غلط">غلط</SelectItem></SelectContent>
                  </Select>
                ) : (
                  <Input value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder={type === 'mc' ? '0' : 'estoy bien'} />
                )}
              </div>
            )}
            <div className="space-y-1.5">
              <Label>توضیح (اختیاری)</Label>
              <Input value={explanation} onChange={(e) => setExplanation(e.target.value)} placeholder="توضیح فارسی بعد از پاسخ" />
            </div>
          </div>
        </ScrollArea>
        <Button className="w-full gap-1.5" disabled={busy || !text}
          onClick={() =>
            onSubmit({
              category, level, type, text, explanation,
              options: type === 'mc' ? options.split('\n').map((x) => x.trim()).filter(Boolean) : null,
              answer: type === 'open' ? null : answer,
            })
          }>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ListChecks className="w-4 h-4" />} ذخیرهٔ سؤال
        </Button>
      </DialogContent>
    </Dialog>
  )
}

// ————————— دیالوگ ساخت آزمون —————————

function ExamDialog({ questions, students, busy, onClose, onSubmit }: {
  questions: QuestionRow[]
  students: { id: string; name: string }[]
  busy: boolean
  onClose: () => void
  onSubmit: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('quiz')
  const [level, setLevel] = useState('')
  const [studentId, setStudentId] = useState('all')
  const [durationMin, setDurationMin] = useState('15')
  const [shuffle, setShuffle] = useState(false)
  const [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState<Set<string>>(new Set())

  // فیلتر بانک سؤال فقط با تغییر بانک یا دستهٔ انتخابی اجرا می‌شود، نه با هر تایپ در فرم
  const filtered = useMemo(
    () => questions.filter((q) => filter === 'all' || q.category === filter || (filter === 'level-A2' && q.level === 'A2')),
    [questions, filter]
  )

  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-base">آزمون جدید</DialogTitle>
          <DialogDescription>سؤال‌ها را از بانک انتخاب کن — شاگرد از پنل خودش آزمون را می‌بیند</DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[60vh] px-1">
          <div className="space-y-3 pe-1">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <Label>عنوان</Label>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="آزمون واژگان واحدهٔ ۳" autoFocus />
              </div>
              <div className="space-y-1.5">
                <Label>نوع</Label>
                <Select value={kind} onValueChange={setKind}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="quiz">آزمون</SelectItem>
                    <SelectItem value="placement">تعیین سطح</SelectItem>
                    <SelectItem value="survey">نظرسنجی</SelectItem>
                    <SelectItem value="final">پایان ترم</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1.5">
                <Label>سطح (اختیاری)</Label>
                <Select value={level || 'none'} onValueChange={(v) => setLevel(v === 'none' ? '' : v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">—</SelectItem>
                    {LEVELS.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>مخاطب</Label>
                <Select value={studentId} onValueChange={setStudentId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">همهٔ شاگردها</SelectItem>
                    {students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>مدت (دقیقه)</Label>
                <Input value={durationMin} onChange={(e) => setDurationMin(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={shuffle} onCheckedChange={(v) => setShuffle(Boolean(v))} />
              ترتیب سؤال‌ها برای هر شاگرد تصادفی باشد
            </label>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>انتخاب سؤال ({faDigits(selected.size)} انتخاب‌شده)</Label>
                <Select value={filter} onValueChange={setFilter}>
                  <SelectTrigger className="w-40 h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">همهٔ دسته‌ها</SelectItem>
                    {Object.entries(CATEGORY_LABELS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="border rounded-lg max-h-56 overflow-y-auto">
                {filtered.map((q) => (
                  <label key={q.id} className="flex items-center gap-2 p-2 border-b last:border-0 text-sm hover:bg-muted/40 cursor-pointer">
                    <Checkbox checked={selected.has(q.id)} onCheckedChange={() => toggle(q.id)} />
                    <span className="text-[10px] text-muted-foreground w-14 shrink-0">{CATEGORY_LABELS[q.category]}</span>
                    <span className="truncate">{q.text}</span>
                  </label>
                ))}
                {filtered.length === 0 && <p className="p-3 text-xs text-muted-foreground text-center">سؤالی در این دسته نیست</p>}
              </div>
            </div>
          </div>
        </ScrollArea>
        <Button className="w-full gap-1.5" disabled={busy || !title || selected.size === 0}
          onClick={() => onSubmit({
            title, kind, level: level || null, studentId: studentId === 'all' ? null : studentId,
            durationMin: Number(durationMin) || null, shuffle, questionIds: [...selected],
          })}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <GraduationCap className="w-4 h-4" />} ساخت آزمون
        </Button>
      </DialogContent>
    </Dialog>
  )
}

// ————————— دیالوگ نمرهٔ دستی —————————

function GradeDialog({ students, busy, onClose, onSubmit }: {
  students: { id: string; name: string }[]
  busy: boolean
  onClose: () => void
  onSubmit: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [studentId, setStudentId] = useState(students[0]?.id || '')
  const [title, setTitle] = useState('')
  const [score, setScore] = useState('')
  const [maxScore, setMaxScore] = useState('20')
  const [kind, setKind] = useState('speaking')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">ثبت نمرهٔ دستی</DialogTitle>
          <DialogDescription>مثلاً امتحان شفاهی، مشارکت کلاس یا تکلیف ویژه</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>شاگرد</Label>
            <Select value={studentId} onValueChange={setStudentId}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {students.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>عنوان</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مکالمهٔ شفاهی مهر" autoFocus />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1.5">
              <Label>نمره</Label>
              <Input value={score} onChange={(e) => setScore(e.target.value.replace(/[^0-9.]/g, ''))} inputMode="decimal" />
            </div>
            <div className="space-y-1.5">
              <Label>از</Label>
              <Input value={maxScore} onChange={(e) => setMaxScore(e.target.value.replace(/[^0-9.]/g, ''))} inputMode="decimal" />
            </div>
            <div className="space-y-1.5">
              <Label>نوع</Label>
              <Select value={kind} onValueChange={setKind}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="speaking">شفاهی</SelectItem>
                  <SelectItem value="writing">نگارش</SelectItem>
                  <SelectItem value="homework">تکلیف</SelectItem>
                  <SelectItem value="participation">مشارکت</SelectItem>
                  <SelectItem value="quiz">کوییز</SelectItem>
                  <SelectItem value="exam">آزمون</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button className="w-full" disabled={busy || !studentId || !title || !score}
            onClick={() => onSubmit({ studentId, title, score: Number(score), maxScore: Number(maxScore), kind })}>
            ثبت نمره
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ————————— دیالوگ AI سؤال‌ساز —————————

function AIQuestionsDialog({ busy, onClose, onGenerate }: {
  busy: boolean
  onClose: () => void
  onGenerate: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [topics, setTopics] = useState('')
  const [level, setLevel] = useState('A2')
  const [count, setCount] = useState('6')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base flex items-center gap-2">
            <Brain className="w-4 h-4 text-violet-600" /> ساخت سؤال با هوش مصنوعی
          </DialogTitle>
          <DialogDescription>سؤال‌ها به بانک اضافه می‌شوند و در ساخت آزمون قابل استفاده‌اند</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>موضوع / محتوای تدریس‌شده</Label>
            <Input value={topics} onChange={(e) => setTopics(e.target.value)} placeholder="مثلاً فعل‌های ارگاتیو، گذشتهٔ ساده، واژگان رستوران" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label>سطح</Label>
              <Select value={level} onValueChange={setLevel}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{LEVELS.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>تعداد</Label>
              <Input value={count} onChange={(e) => setCount(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" />
            </div>
          </div>
          <Button className="w-full gap-1.5" disabled={busy || !topics}
            onClick={() => onGenerate({ topics, level, count: Number(count) })}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-violet-600" />} بساز
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ————————— نمرهٔ نهایی تلاش —————————

function AttemptGradeDialog({ attempt, busy, onClose, onSubmit }: {
  attempt: ExamRow['attempts'][number]
  busy: boolean
  onClose: () => void
  onSubmit: (payload: Record<string, unknown>) => Promise<void>
}) {
  const [score, setScore] = useState(attempt.score != null ? String(attempt.score) : String(attempt.autoScore ?? ''))
  const [feedback, setFeedback] = useState(attempt.feedback || '')
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-base">نمرهٔ نهایی — {attempt.studentName}</DialogTitle>
          {attempt.autoScore != null && (
            <DialogDescription>نمرهٔ خودکار: {faDigits(attempt.autoScore)} از ۱۰۰</DialogDescription>
          )}
        </DialogHeader>
        <div className="space-y-3">
          {attempt.feedback && (
            <div className="rounded-lg border bg-violet-50 dark:bg-violet-950/30 p-3 max-h-40 overflow-y-auto">
              <p className="text-[11px] font-medium text-violet-700 dark:text-violet-300 mb-1">🤖 تصحیح هوشمند تشریحی:</p>
              <pre className="whitespace-pre-wrap text-[11px] leading-5 font-sans" dir="auto">{attempt.feedback}</pre>
            </div>
          )}
          <div className="space-y-1.5">
            <Label>نمرهٔ نهایی (۰ تا ۱۰۰)</Label>
            <Input value={score} onChange={(e) => setScore(e.target.value.replace(/[^0-9]/g, ''))} inputMode="numeric" autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label>بازخورد (به شاگرد در تلگرام می‌رسد)</Label>
            <textarea
              className="flex min-h-20 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
              value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="اختیاری" maxLength={1000}
            />
          </div>
          <Button className="w-full" disabled={busy || score === ''}
            onClick={() => onSubmit({ score: Number(score), feedback })}>
            ثبت و اطلاع به شاگرد
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/* ————————————————————————————————————————————————
 * نسخهٔ ۳۲ — ایمپورت سؤال از خروجی AIهای دیگر:
 *  ۱) JSON آرایه‌ای (ChatGPT/Claude/Gemini…)
 *  ۲) متن ساخت‌یافتهٔ سؤال‌های چندگزینه‌ای شماره‌دار
 * پیش‌نمایش تخت، سپس bulk_add به بانک.
 * ———————————————————————————————————————————————— */

interface ParsedQuestion {
  type: 'mc' | 'tf' | 'blank' | 'open'
  text: string
  options: string[] | null
  answer: string | null
  explanation: string | null
}

const ANSWER_LINE_RE = /^\s*(?:answer|answers|correct|پاسخ|جواب|گزینه[\sـ]*درست|درست)\s*[:\-–]\s*(.+)$/i
const OPTION_LINE_RE = /^\s*(?:\(?([a-hA-Hا-ی]|الف|ب|ج|د)\)|([a-hA-H])\.|\(?([1-9])\)|([1-9])[.)]|[•\-*–]\s)\s*(.+)$/u
const Q_LINE_RE = /^\s*(?:Q[\s.:]?[\d۰-۹]+[.)\]:]?|[\d۰-۹]+\s*[.):\]]|[سسؤالئ]+\s*[\d۰-۹]+\s*[.):\]:]?|\(?[\d۰-۹]+\))\s*(.+)$/u

/** حرف/شمارهٔ گزینه → اندیس صفرمبنا */
function optionIndex(token: string, options: string[] | null): number {
  const t = String(token || '').trim()
  if (!t) return -1
  const lower = t.toLowerCase()
  const latin = 'abcdefgh'.indexOf(lower)
  if (latin >= 0) return latin
  const fa = ['الف', 'ب', 'ج', 'د', 'هـ', 'و'].indexOf(t)
  if (fa >= 0) return fa
  const num = parseInt(String(t).replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))), 10)
  if (!isNaN(num) && num >= 1) return num - 1
  // خودِ متن گزینه — اولین تطابق
  if (options) {
    const idx = options.findIndex((o) => o && String(t).includes(o.slice(0, 12)))
    if (idx >= 0) return idx
  }
  return -1
}

function normalizeJsonQ(it: Record<string, unknown>): ParsedQuestion | null {
  const text = String(it.text ?? it.question ?? it.q ?? it.title ?? '').trim()
  if (!text) return null
  const rawOpts = (Array.isArray(it.options) ? it.options : Array.isArray(it.choices) ? it.choices : Array.isArray(it.answers) ? it.answers : null) as unknown[] | null
  const options = rawOpts ? rawOpts.map((o) => String(typeof o === 'object' && o && 'text' in o ? String((o as { text?: string }).text ?? '') : String(o ?? '')).trim()).filter(Boolean).slice(0, 6) : null
  const rawAns = it.answer ?? it.correct ?? it.correctAnswer ?? it.answerIndex ?? it.correctIndex
  const t = String(it.type ?? it.kind ?? '')
  let type: ParsedQuestion['type'] = 'mc'
  if (/true|false|tf|verdadero/i.test(t) || /^(true|false|درست|غلط)\s*$/i.test(String(rawAns ?? ''))) type = 'tf'
  else if (/blank|fill|complet/i.test(t)) type = 'blank'
  else if (/open|short|essay|descript/i.test(t)) type = 'open'
  if (type === 'mc' && (!options || options.length < 2)) {
    // شاید TF است؟ گزینه‌های درست/غلط نداریم → open می‌ماند تا معتبر بماند
    type = 'open'
  }
  let answer: string | null = null
  if (rawAns != null && String(rawAns).trim() !== '') {
    const aStr = String(rawAns).trim()
    if (type === 'mc' && options) {
      const idx = /^\d+$/.test(aStr) ? parseInt(aStr, 10) - (it.answerIndex != null ? 0 : 1) : optionIndex(aStr, options)
      answer = idx >= 0 && idx < options.length ? String(idx) : String(Math.max(0, optionIndex(aStr, options)))
    } else {
      answer = aStr
    }
  }
  if (type !== 'open' && (answer == null || answer === '')) return null
  return {
    type,
    text: text.slice(0, 1000),
    options: type === 'mc' ? options : null,
    answer,
    explanation: it.explanation ? String(it.explanation).slice(0, 1000) : it.rationale ? String(it.rationale).slice(0, 1000) : null,
  }
}

/** متن ساخت‌یافته: سؤال‌های شماره‌دار با گزینه‌ها و خط Answer */
function parseTextQuestions(text: string): ParsedQuestion[] {
  const lines = text.split(/\r?\n/)
  const out: ParsedQuestion[] = []
  let cur: { text: string; options: string[]; answer: string | null; explanation: string | null } | null = null
  const push = () => {
    if (!cur) return
    if (cur.options.length >= 2 && cur.answer != null) {
      const idx = optionIndex(cur.answer, cur.options)
      if (idx >= 0 && idx < cur.options.length) {
        out.push({ type: 'mc', text: cur.text, options: cur.options, answer: String(idx), explanation: cur.explanation })
        return
      }
    }
    // بدون گزینه → سؤال باز/جای‌خالی با پاسخ متنی
    out.push({ type: cur.answer ? 'blank' : 'open', text: cur.text, options: null, answer: cur.answer, explanation: cur.explanation })
  }
  for (const line of lines) {
    const raw = line.trim()
    if (!raw) continue
    const ansM = ANSWER_LINE_RE.exec(raw)
    if (ansM && cur) {
      cur.answer = ansM[1].trim()
      continue
    }
    const qM = Q_LINE_RE.exec(raw)
    if (qM && !OPTION_LINE_RE.test(raw)) {
      push()
      cur = { text: qM[1].trim(), options: [], answer: null, explanation: null }
      continue
    }
    if (cur) {
      const optM = OPTION_LINE_RE.exec(raw)
      if (optM) {
        const optionText = (optM[5] || optM[4] || optM[3] || '').trim()
        if (optionText) cur.options.push(optionText)
        continue
      }
      // توضیح بعد از پاسخ یا ادامهٔ متن سؤال
      if (/^(?:توضیح|explanation|why|rationale)\s*[:\-]/i.test(raw)) cur.explanation = raw.replace(/^[^:\-]+[:\-]\s*/, '').trim()
      else cur.text += ' ' + raw
    }
  }
  push()
  return out
}

/**
 * اپدیت فوق‌سنگین — پارس CSV بانک سؤال:
 * سطرِ سرستون اجباری است (ستون‌ها: text[,options][,answer][,type][,explanation]
 * یا نام‌های فارسی/انگلیسی هم‌ارز)؛ جداکننده کاما یا سمی‌کالن؛ گزینه‌ها داخل سلول با |
 * جدا می‌شوند؛ پاسخ چندگزینه‌ای می‌تواند عدد ۱-مبنا یا متن گزینه باشد.
 */
const CSV_COL_ALIASES: Record<string, string[]> = {
  text: ['text', 'question', 'q', 'سوال', 'سؤال'],
  options: ['options', 'choices', 'گزینهها', 'گزینه‌ها'],
  answer: ['answer', 'correct', 'پاسخ', 'جواب'],
  type: ['type', 'نوع'],
  explanation: ['explanation', 'توضیح', 'توضیحات'],
}

/** سلول‌های CSV با پشتیبانی نقل‌قول — جداکننده از سرستون تشخیص داده می‌شود */
function splitCsvLine(line: string, delim: string): string[] {
  const cells: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i++ } else inQuotes = !inQuotes
    } else if (ch === delim && !inQuotes) {
      cells.push(cur); cur = ''
    } else cur += ch
  }
  cells.push(cur)
  return cells.map((c) => c.trim())
}

function parseCsvQuestions(raw: string): ParsedQuestion[] {
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim() !== '')
  if (lines.length < 2) return []
  // جداکننده: آن که در سرستون سلول بیشتری می‌دهد
  const headerLine = lines[0]
  const delim = headerLine.split(';').length > headerLine.split(',').length ? ';' : ','
  const header = splitCsvLine(headerLine, delim).map((h) => h.toLowerCase().replace(/[\u200c\s_-]/g, ''))
  const colIdx: Record<string, number> = {}
  for (const [canon, aliases] of Object.entries(CSV_COL_ALIASES)) {
    const i = header.findIndex((h) => aliases.includes(h) || aliases.includes(h.replace(/[\u200c]/g, '')))
    if (i >= 0) colIdx[canon] = i
  }
  // سرستون معتبر حداقل باید text و answer یا options را بشناسد
  if (colIdx.text === undefined || (colIdx.answer === undefined && colIdx.options === undefined)) return []
  const out: ParsedQuestion[] = []
  const VALID_TYPES = ['mc', 'tf', 'blank', 'open']
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line, delim)
    if (cells.length === 0 || cells.every((c) => c === '')) continue
    const text = (cells[colIdx.text] ?? '').trim()
    if (!text) continue
    let options: string[] | null = null
    if (colIdx.options !== undefined && (cells[colIdx.options] ?? '').trim() !== '') {
      const optCell = cells[colIdx.options] ?? ''
      options = optCell.split(/\||·/).map((o) => o.trim()).filter((o) => o !== '')
    }
    let type = colIdx.type !== undefined ? String(cells[colIdx.type] ?? '').trim().toLowerCase() : ''
    if (!VALID_TYPES.includes(type)) type = ''
    if (!type) type = options && options.length >= 2 ? 'mc' : 'open'
    let answer: string | null = null
    if (colIdx.answer !== undefined) {
      const a = String(cells[colIdx.answer] ?? '').trim()
      if (a !== '') {
        if (type === 'mc' && options && options.length > 0) {
          const num = Number(a)
          if (Number.isFinite(num) && num >= 1 && num <= options.length) answer = String(num - 1)
          else {
            const idx = options.findIndex((o) => o.toLowerCase() === a.toLowerCase())
            answer = idx >= 0 ? String(idx) : a
          }
        } else answer = a
      }
    }
    const explanation = colIdx.explanation !== undefined ? (String(cells[colIdx.explanation] ?? '').trim() || null) : null
    out.push({ type: type as ParsedQuestion['type'], text, options: options && options.length >= 2 ? options : null, answer, explanation })
  }
  return out
}

function parseAIQuestions(raw: string): ParsedQuestion[] {
  const text = String(raw || '').trim()
  if (!text) return []
  // ۱) JSON — از اولین براکت/کولjson شروع کن (متن اطرافش را رد کن)
  const first = Math.min(...[text.indexOf('['), text.indexOf('{')].filter((i) => i >= 0).concat([Infinity]))
  if (first !== Infinity) {
    for (let end = text.length; end > first; end--) {
      const slice = text.slice(first, end)
      try {
        const parsed = JSON.parse(slice)
        const arr = Array.isArray(parsed) ? parsed : (parsed?.questions ?? parsed?.items ?? parsed?.data ?? null)
        if (Array.isArray(arr)) {
          const qs = arr.map((x) => (x && typeof x === 'object' ? normalizeJsonQ(x as Record<string, unknown>) : null)).filter(Boolean) as ParsedQuestion[]
          if (qs.length > 0) return qs
        }
      } catch { /* برش کوچکتر بعدی */ }
    }
  }
  // ۲) CSV با سرستون (اپدیت فوق‌سنگین) — قبل از پارسِ متن ساخت‌یافته
  const csv = parseCsvQuestions(text)
  if (csv.length > 0) return csv
  // ۳) متن ساخت‌یافته
  return parseTextQuestions(text)
}

const TYPE_LABEL_FA: Record<string, string> = { mc: 'چندگزینه‌ای', tf: 'درست/غلط', blank: 'جای‌خالی', open: 'باز' }


/** دور ۸۴ — ورودِ آزمون از فایلِ خروجیِ دفتر کلاس: محتوای JSON در جعبه می‌نشیند؛
 * سؤال‌های تکراری خودکار به بانکِ موجود ارجاع می‌شوند و آزمونِ واردی «پیش‌نویس» می‌آید —
 * استاد شاگرد/گروه را می‌چیند و خودش بازش می‌کند. */
function ExamImportDialog({ busy, onClose, onImported }: { busy: boolean; onClose: () => void; onImported: () => void }) {
  const { toast } = useToast()
  const [raw, setRaw] = useState('')
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ examId: string; createdQuestions: number; reusedQuestions: number; skippedDuplicates: number } | null>(null)

  // فایلِ خروجیِ آزمون: محتوا در همان جعبهٔ متن می‌نشیند و همان مسیرِ اعتبارسنجیِ هسته را می‌رود
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try {
      setRaw((await f.text()).replace(/^\uFEFF/, ''))
      setResult(null)
    } catch (e2) {
      toast(toastError(e2, 'خواندن فایل ناموفق بود'))
    }
  }

  const doImport = async () => {
    if (!raw.trim()) return
    setSending(true)
    try {
      const r = await api<{ examId: string; createdQuestions: number; reusedQuestions: number; skippedDuplicates: number }>('/api/exams', {
        body: { action: 'import_exam', payload: raw },
      })
      setResult(r)
      onImported()
    } catch (e) {
      toast(toastError(e, 'ورود آزمون ناموفق بود'))
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent dir="rtl" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-base">ورود آزمون از فایل JSON</DialogTitle>
          <DialogDescription>
            فایلِ خروجیِ آزمونِ دفتر کلاس را انتخاب یا بچسبان — سؤال‌های تکراری به بانکِ موجود ارجاع می‌شوند و آزمون به‌صورت «پیش‌نویس» ساخته می‌شود.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <input type="file" accept=".json,application/json" onChange={onFile} className="text-xs" />
          <textarea
            dir="ltr"
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value)
              setResult(null)
            }}
            placeholder='{ "format": "daftar-class-exam", "version": 1, "exam": { "title": "…" }, "questions": [ … ] }'
            className="w-full h-44 rounded-lg border bg-background p-2 text-xs font-mono"
          />
          {result && (
            <p className="text-xs text-emerald-600">
              آزمون ساخته شد — {faDigits(result.createdQuestions)} سؤالِ تازه، {faDigits(result.reusedQuestions)} ارجاع به موجود
              {result.skippedDuplicates ? `، ${faDigits(result.skippedDuplicates)} تکراریِ ردشده` : ''} — در تب «آزمون‌ها» به‌صورت پیش‌نویس.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={onClose}>انصراف</Button>
            <Button size="sm" disabled={busy || sending || !raw.trim()} onClick={doImport}>
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} ورود آزمون
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
