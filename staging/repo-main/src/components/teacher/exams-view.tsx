'use client'

import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookMarked, Brain, FileSpreadsheet, GraduationCap, Loader2, Pencil, Plus,
  Sparkles, Trash2, XCircle, CheckCircle2, ListChecks,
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
import { api, toastError } from '@/lib/client'
import { faDigits } from '@/lib/jalali'
import { cn } from '@/lib/utils'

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
  const [gradeAttempt, setGradeAttempt] = useState<ExamRow['attempts'][number] | null>(null)

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['questions'] })
    qc.invalidateQueries({ queryKey: ['exams'] })
    qc.invalidateQueries({ queryKey: ['grades'] })
  }

  const act = async (url: string, body: Record<string, unknown>, okMsg?: string) => {
    setBusy(true)
    try {
      const r = await api<{ created?: number; appliedNote?: string }>(url, { body })
      toast({ title: okMsg || 'ثبت شد', ...(r.created ? { description: `${faDigits(r.created)} مورد ساخته شد` } : {}), ...(r.appliedNote ? { description: r.appliedNote } : {}) })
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
                    <Button size="sm" variant="outline" className="h-8 text-xs"
                      onClick={() => act('/api/exams', { action: 'set_status', id: e.id, status: e.status === 'open' ? 'closed' : 'open' }, e.status === 'open' ? 'آزمون بسته شد' : 'آزمون باز شد')}>
                      {e.status === 'open' ? <><XCircle className="w-3.5 h-3.5" /> بستن</> : <><CheckCircle2 className="w-3.5 h-3.5" /> بازکردن</>}
                    </Button>
                    <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => act('/api/exams', { action: 'delete', id: e.id }, 'حذف شد')}>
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
                  <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => act('/api/questions', { action: 'delete', id: q.id }, 'حذف شد')}>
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
                          <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={() => act('/api/grades', { action: 'delete', id: g.id }, 'حذف شد')}>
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
              value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="اختیاری"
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
