'use client'

import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { STUDENT_PERM_DEFS, parsePerms, serializePerms, type PermMap } from '@/lib/perm-defs'
import { cn } from '@/lib/utils'
import {
  Camera,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Link2,
  Loader2,
  Mail,
  MessageCircle,
  MessagesSquare,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Send,
  Trash2,
  TrendingUp,
  UserPlus,
  UserRound,
  Users,
  UsersRound,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import ChatDialog from '@/components/teacher/chat-dialog'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useAppData, useInvalidate, api, studentPageUrl, getStudentTokens } from '@/lib/client'
import { isInternalUrl } from '@/lib/url'
import { buildStudentShareMessage, openShareWindow, telegramShareUrl, whatsappShareUrl } from '@/lib/share'
import { faDigits, formatDuration, formatHours, formatJalali, jalaliMonthKey, jalaliMonthLabel, relativeDayLabel } from '@/lib/jalali'
import { computeGamify, type GamifyStats } from '@/lib/gamify'
import { useToast } from '@/hooks/use-toast'
import { QrDialog } from '@/components/teacher/qr-dialog'
import { SESSION_STATUS_LABELS, SESSION_STATUS_COLORS, STUDENT_STATUS_LABELS, STUDENT_STATUS_COLORS } from '@/lib/types'
import type { StudentWithStats, SessionDTO, TaskDTO } from '@/lib/types'

interface StudentForm {
  name: string
  email: string
  level: string
  notes: string
}

const EMPTY_FORM: StudentForm = { name: '', email: '', level: '', notes: '' }

/** فیلدهای دیالوگ «پروفایل» — مکمل ویرایش پایه (نام/ایمیل/سطح/یادداشت) */
interface ProfileForm {
  status: string
  birthYear: string
  birthday: string
  goal: string
  materials: string
  monthlyGoalMinutes: string
  telegramChatId: string
  parentEmail: string
  parentChatId: string
  familyKey: string
}

const EMPTY_PROFILE: ProfileForm = {
  status: 'active',
  birthYear: '',
  birthday: '',
  goal: '',
  materials: '',
  monthlyGoalMinutes: '',
  telegramChatId: '',
  parentEmail: '',
  parentChatId: '',
  familyKey: '',
}

const STUDENT_STATUSES = ['active', 'paused', 'finished'] as const

/** قالب‌های آمادهٔ پیام مستقیم تلگرام — {name} با نام شاگرد جایگزین می‌شود */
const TG_QUICK_TEMPLATES: { label: string; subject: string; body: string }[] = [
  {
    label: 'یادآوری تکلیف',
    subject: 'یادآوری تکلیف',
    body: 'سلام {name} 👋\nیادآوری می‌کنم تکالیف این هفته را هنوز تحویل ندادی. لطفاً از صفحهٔ شخصی‌ات تیک بزن و تحویل بده. 🌻',
  },
  {
    label: 'تشویق',
    subject: 'آفرین!',
    body: 'سلام {name} 👏\nپیشرفت این هفته‌ات عالی بود — دقیقه‌های تمرین و نظم تحویل‌دادنت را دیدم. همین‌طور ادامه بده!',
  },
  {
    label: 'وقت کلاس',
    subject: 'یادآوری کلاس',
    body: 'سلام {name} 👋\nکلاسمان طبق برنامه برگزار می‌شود. اگر تغییر لازم داری زودتر خبر بده.',
  },
  {
    label: 'جابجایی کلاس',
    subject: 'تغییر برنامهٔ کلاس',
    body: 'سلام {name} 👋\nکلاس این هفته جابجا می‌شود. زمان جدید را جداگانه اطلاع می‌دهم.',
  },
  {
    label: 'تمرین تلفظ',
    subject: 'تمرین تلفظ',
    body: 'سلام {name} 🎧\nیک تمرین تلفظ تازه برایت گذاشتم — از صفحهٔ شخصی‌ات گوش بده و صدایت را ضبط کن.',
  },
  {
    label: 'پیام آزاد',
    subject: 'پیام از استاد',
    body: 'سلام {name} 👋',
  },
]

const PHOTO_MAX_BYTES = 4 * 1024 * 1024
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** آرایه/مقدار ثابت برای شاگردهای بی‌تکلیف — تا props کارت پایدار بماند و memo کار کند */
const NO_TASKS: TaskDTO[] = []
const EMPTY_GAMIFY = computeGamify(NO_TASKS)

/** عدد با یک رقم اعشار و ارقام فارسی */
const faNum = (n: number): string => faDigits(String(Math.round(n * 10) / 10).replace('.', '٫'))

/** تبدیل ارقام فارسی ورودی به لاتین (برای فیلدهای عددی) */
const faToEnDigits = (s: string): string => s.replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)))

/** حروف اول نام برای آواتار بی‌عکس */
const initialsOf = (name: string): string =>
  name.trim().split(/\s+/).slice(0, 2).map((p) => p.charAt(0)).join(' ')

/** کپی متن با فال‌بک برای مرورگرهای قدیمی */
async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
  }
}

/** لینک گزارش خانواده از کلید خانوادگی (f=) */
function familyLinkUrl(key: string, base: string | null): string {
  const origin = base || (typeof window !== 'undefined' ? window.location.origin : '')
  return `${origin}/?f=${key}`
}

/**
 * قواعد چاپ گزارش ماهانه: هنگام چاپ فقط محتوای .dk-print دیده می‌شود؛
 * بقیهٔ صفحه (داشبورد، سایر دیالوگ‌ها و دکمه‌ها) مخفی می‌ماند.
 */
const MONTH_REPORT_PRINT_CSS = `
@media print {
  body * { visibility: hidden !important; }
  .dk-print, .dk-print * { visibility: visible !important; }
  .dk-print {
    position: absolute !important;
    top: 0 !important;
    left: 0 !important;
    width: 100% !important;
    max-width: none !important;
    max-height: none !important;
    height: auto !important;
    overflow: visible !important;
    transform: none !important;
    margin: 0 !important;
    border: none !important;
    box-shadow: none !important;
    border-radius: 0 !important;
    background: #fff !important;
    color: #000 !important;
    padding: 16px !important;
  }
  .dk-print * { color: #000 !important; background: transparent !important; box-shadow: none !important; text-shadow: none !important; }
  .dk-print table, .dk-print th, .dk-print td { border-color: #999 !important; }
  .dk-print .dk-no-print { display: none !important; }
  .dk-print [data-slot='dialog-close'] { display: none !important; }
}
`

export default function StudentsView() {
  const { data, isLoading } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<StudentForm>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<StudentWithStats | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [qrTarget, setQrTarget] = useState<StudentWithStats | null>(null)

  // دیالوگ پروفایل کامل
  const [profileTarget, setProfileTarget] = useState<StudentWithStats | null>(null)
  // دسترسی‌های تفصیلی این شاگرد (نسخهٔ ۱۴) — ربات + وب هم‌زمان تبعیت می‌کنند
  const [profilePerms, setProfilePerms] = useState<PermMap>({})
  const [profileForm, setProfileForm] = useState<ProfileForm>(EMPTY_PROFILE)
  const [profileSaving, setProfileSaving] = useState(false)
  const [photoBusy, setPhotoBusy] = useState(false)
  // تستِ آیدی تلگرام شاگرد/والد (ارسال پیام آزمایشی)
  const [tgTesting, setTgTesting] = useState(false)
  // ارسال پیام مستقیم تلگرام از پروفایل (آیدی عددی + سازندهٔ پیام)
  const [tgDraftSubject, setTgDraftSubject] = useState('')
  const [tgDraft, setTgDraft] = useState('')
  const [tgSendRole, setTgSendRole] = useState<'student' | 'parent' | 'both'>('student')
  const [tgSending, setTgSending] = useState(false)
  const [tgIdCopied, setTgIdCopied] = useState(false)
  const [familyCopied, setFamilyCopied] = useState(false)
  const photoInputRef = useRef<HTMLInputElement>(null)

  // پیام آزاد به شاگرد
  const [messageTarget, setMessageTarget] = useState<StudentWithStats | null>(null)
  const [messageForm, setMessageForm] = useState<{ subject: string; body: string }>({ subject: '', body: '' })
  const [messageSending, setMessageSending] = useState(false)

  // گفتگوی وب دوطرفه (دور ۴۵) — روی همان رشتهٔ چت تلگرام
  const [chatTarget, setChatTarget] = useState<StudentWithStats | null>(null)

  // گزارش ماهانهٔ چاپی
  const [reportTarget, setReportTarget] = useState<StudentWithStats | null>(null)

  // ——— بهینه‌سازی رندر: محاسبات سنگین فقط با تغییر داده، نه در هر رندر ———
  const allTasks = data?.tasks
  /** تکالیف گروه‌بندی‌شده بر اساس شاگرد — جایگزین filter توی map (O(n²) → O(n)) */
  const tasksByStudent = useMemo(() => {
    const m = new Map<string, TaskDTO[]>()
    for (const t of allTasks ?? []) {
      const arr = m.get(t.studentId)
      if (arr) arr.push(t)
      else m.set(t.studentId, [t])
    }
    return m
  }, [allTasks])

  /** امتیاز/زنجیره + دقیقه‌های تمرین ماه شمسی هر شاگرد — یک‌بار به‌ازای هر دادهٔ تازه */
  const studentExtras = useMemo(() => {
    const m = new Map<string, { gamify: GamifyStats; monthPracticeMinutes: number }>()
    const monthKey = jalaliMonthKey(new Date())
    for (const [studentId, ts] of tasksByStudent) {
      let seconds = 0
      for (const t of ts) {
        if (t.submission && jalaliMonthKey(new Date(t.submission.submittedAt)) === monthKey) {
          seconds += t.submission.practiceSeconds ?? 0
        }
      }
      m.set(studentId, { gamify: computeGamify(ts), monthPracticeMinutes: Math.round(seconds / 60) })
    }
    return m
  }, [tasksByStudent])

  // هندلرهای پایدار برای کارت‌های memo شده
  const requestDelete = useCallback((s: StudentWithStats) => setDeleteTarget(s), [])
  const requestQr = useCallback((s: StudentWithStats) => setQrTarget(s), [])
  const requestMessage = useCallback((s: StudentWithStats) => setMessageTarget(s), [])
  const requestReport = useCallback((s: StudentWithStats) => setReportTarget(s), [])
  const closeQr = useCallback(() => setQrTarget(null), [])
  const closeReport = useCallback(() => setReportTarget(null), [])

  const openAdd = () => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setDialogOpen(true)
  }

  const openEdit = useCallback((s: StudentWithStats) => {
    setEditingId(s.id)
    setForm({ name: s.name, email: s.email || '', level: s.level || '', notes: s.notes || '' })
    setDialogOpen(true)
  }, [])

  const openProfile = useCallback((s: StudentWithStats) => {
    setProfileTarget(s)
    setProfilePerms(parsePerms(s.permissions, STUDENT_PERM_DEFS))
    setProfileForm({
      status: s.status || 'active',
      birthYear: s.birthYear !== null ? String(s.birthYear) : '',
      birthday: (s as unknown as { birthday?: string | null }).birthday || '',
      goal: s.goal || '',
      materials: s.materials || '',
      monthlyGoalMinutes: s.monthlyGoalMinutes !== null ? String(s.monthlyGoalMinutes) : '',
      telegramChatId: s.telegramChatId || '',
      parentEmail: s.parentEmail || '',
      parentChatId: s.parentChatId || '',
      familyKey: s.familyKey || '',
    })
    // پیش‌فرضِ هدفت ارسال: اولین راه وصل موجود
    const defaultRole = s.telegramChatId && s.parentChatId ? 'both' : s.parentChatId && !s.telegramChatId ? 'parent' : 'student'
    setTgSendRole(defaultRole)
    setTgDraftSubject('')
    setTgDraft('')
    setTgIdCopied(false)
  }, [])

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast({ title: 'نام شاگرد را وارد کن', variant: 'destructive' })
      return
    }
    setSaving(true)
    try {
      if (editingId) {
        await api(`/api/students/${editingId}`, { method: 'PATCH', body: form })
        toast({ title: 'اطلاعات شاگرد به‌روز شد' })
      } else {
        await api('/api/students', { body: form })
        toast({ title: `${form.name} اضافه شد`, description: 'حالا جلساتش را ثبت کن.' })
      }
      setDialogOpen(false)
      await invalidate()
    } catch (e) {
      toast({
        title: 'ذخیره ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setSaving(false)
    }
  }

  /** ذخیرهٔ پروفایل کامل — فقط فیلدهای همین دیالوگ را PATCH می‌کند */
  const handleProfileSave = async () => {
    if (!profileTarget) return
    const birthYear = faToEnDigits(profileForm.birthYear.trim())
    if (birthYear && (!/^\d+$/.test(birthYear) || Number(birthYear) < 1000 || Number(birthYear) > 2100)) {
      toast({ title: 'سال تولد را درست وارد کن', description: 'مثلاً: ۱۳۸۵ یا 2007', variant: 'destructive' })
      return
    }
    const goalMinutes = faToEnDigits(profileForm.monthlyGoalMinutes.trim())
    if (goalMinutes && (!/^\d+$/.test(goalMinutes) || Number(goalMinutes) <= 0)) {
      toast({ title: 'هدف تمرین ماهانه را به دقیقه وارد کن', description: 'مثلاً: 600 برای ۱۰ ساعت در ماه', variant: 'destructive' })
      return
    }
    setProfileSaving(true)
    try {
      // تولد شمسی «ماه/روز» — مثل 3/12 (۶۰)
      const birthdayRaw = faToEnDigits(profileForm.birthday.trim()).replace(/[\s.-]/g, '/')
      const birthdayMatch = /^(\d{1,2})\/(\d{1,2})$/.exec(birthdayRaw)
      if (birthdayRaw && !birthdayMatch) {
        toast({ title: 'تولد را به شکل «ماه/روز» شمسی وارد کن', description: 'مثلاً: ۳/۱۲ یعنی ۱۲ اسفند', variant: 'destructive' })
        return
      }
      const birthday = birthdayMatch ? `${parseInt(birthdayMatch[1], 10)}/${parseInt(birthdayMatch[2], 10)}` : null
      await api(`/api/students/${profileTarget.id}`, {
        method: 'PATCH',
        body: {
          status: profileForm.status,
          birthYear: birthYear ? Number(birthYear) : null,
          birthday,
          goal: profileForm.goal.trim() || null,
          materials: profileForm.materials.trim() || null,
          monthlyGoalMinutes: goalMinutes ? Number(goalMinutes) : null,
          telegramChatId: profileForm.telegramChatId.trim() || null,
          parentEmail: profileForm.parentEmail.trim() || null,
          parentChatId: profileForm.parentChatId.trim() || null,
          familyKey: profileForm.familyKey.trim() || null,
          // دسترسی‌های تفصیلی (نسخهٔ ۱۴)
          permissions: STUDENT_PERM_DEFS.every((d) => profilePerms[d.key] !== false)
            ? null
            : serializePerms(profilePerms),
        },
      })
      toast({ title: 'پروفایل به‌روز شد' })
      setProfileTarget(null)
      await invalidate()
    } catch (e) {
      toast({
        title: 'ذخیرهٔ پروفایل ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setProfileSaving(false)
    }
  }

  /**
   * پیام آزمایشی به آیدی تلگرام شاگرد/والد — همان چیزی که الان در فرم است
   * (اگر ذخیره نشده باشد هم تست می‌شود تا قبل از ذخیره از درستی‌اش مطمئن شوی).
   * کاربر باید یک بار به ربات Start زده باشد.
   */
  const testStudentTelegram = async () => {
    if (!profileTarget) return
    const studentId = profileForm.telegramChatId.trim()
    const parentId = profileForm.parentChatId.trim()
    if (!studentId && !parentId) {
      toast({ title: 'اول آیدی عددی تلگرام را در فرم بنویس', variant: 'destructive' })
      return
    }
    setTgTesting(true)
    const results: string[] = []
    try {
      if (studentId) {
        try {
          await api('/api/telegram', { body: { action: 'testStudent', studentId: profileTarget.id, role: 'student', chatId: studentId } })
          results.push('شاگرد: رسید ✓')
        } catch (e) {
          results.push(`شاگرد: ${e instanceof Error ? e.message : 'نرسید'}`)
        }
      }
      if (parentId) {
        try {
          await api('/api/telegram', { body: { action: 'testStudent', studentId: profileTarget.id, role: 'parent', chatId: parentId } })
          results.push('والد: رسید ✓')
        } catch (e) {
          results.push(`والد: ${e instanceof Error ? e.message : 'نرسید'}`)
        }
      }
      const allOk = results.every((r) => r.includes('✓'))
      toast({
        title: allOk ? 'پیام آزمایشی رفت' : 'ارسال به بعضی آیدی‌ها نرسید',
        description: results.join(' — '),
        variant: allOk ? 'default' : 'destructive',
      })
    } finally {
      setTgTesting(false)
    }
  }

  /**
   * ارسال پیام مستقیم تلگرام به شاگرد/والد از همین پروفایل.
   * آیدیِ داخل فرم (حتی ذخیره‌نشده) اولویت دارد — می‌توانی آیدی تازه بنویسی و بلافاصله پیام بدهی.
   */
  const sendProfileTelegram = async () => {
    if (!profileTarget) return
    const body = tgDraft.trim()
    if (!body) {
      toast({ title: 'متن پیام را بنویس', variant: 'destructive' })
      return
    }
    const studentId = profileForm.telegramChatId.trim()
    const parentId = profileForm.parentChatId.trim()
    if (tgSendRole !== 'parent' && !studentId) {
      toast({ title: 'آیدی عددی تلگرام شاگرد خالی است', description: 'همین بالا در فرم واردش کن — بعد هم ذخیره کن تا بماند.', variant: 'destructive' })
      return
    }
    if (tgSendRole !== 'student' && !parentId) {
      toast({ title: 'آیدی عددی تلگرام والد خالی است', variant: 'destructive' })
      return
    }
    setTgSending(true)
    try {
      const r = await api<{ ok?: boolean; sent?: number; total?: number }>('/api/telegram', {
        body: {
          action: 'sendToStudent',
          studentId: profileTarget.id,
          role: tgSendRole,
          subject: tgDraftSubject.trim() || 'پیام از استاد',
          body,
          studentChatId: studentId,
          parentChatId: parentId,
        },
      })
      const sent = r.sent ?? 1
      const total = r.total ?? 1
      toast({
        title: 'پیام تلگرام رفت ✓',
        description: total > 1 ? `به ${faDigits(sent)} گیرنده از ${faDigits(total)} نفر رسید.` : 'همین حالا تلگرامش را چک کن.',
      })
      setTgDraft('')
      setTgDraftSubject('')
    } catch (e) {
      toast({
        title: 'ارسال پیام تلگرام ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setTgSending(false)
    }
  }

  /** کپی آیدی عددی تلگرام شاگرد از فرم پروفایل */
  const copyStudentTelegramId = async () => {
    const id = profileForm.telegramChatId.trim()
    if (!id) return
    await copyToClipboard(id)
    setTgIdCopied(true)
    setTimeout(() => setTgIdCopied(false), 2000)
  }

  /** آپلود عکس پروفایل — FormData به‌صورت خام (بدون JSON) فرستاده می‌شود */
  const handlePhotoUpload = async (file: File) => {
    if (!profileTarget) return
    if (!PHOTO_TYPES.includes(file.type)) {
      toast({ title: 'فقط عکس JPG/PNG/WebP', variant: 'destructive' })
      return
    }
    if (file.size > PHOTO_MAX_BYTES) {
      toast({ title: 'حجم عکس باید کمتر از ۴ مگابایت باشد', variant: 'destructive' })
      return
    }
    setPhotoBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await fetch(`/api/students/${profileTarget.id}/photo`, { method: 'POST', body: fd })
      const json = (await r.json().catch(() => ({}))) as { photoPath?: string | null; error?: string }
      if (!r.ok) throw new Error(json.error || 'آپلود عکس ناموفق بود')
      setProfileTarget((prev) => (prev ? { ...prev, photoPath: json.photoPath ?? null } : prev))
      toast({ title: 'عکس پروفایل به‌روز شد' })
      await invalidate()
    } catch (e) {
      toast({
        title: 'آپلود عکس ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setPhotoBusy(false)
    }
  }

  /** حذف عکس پروفایل */
  const handlePhotoDelete = async () => {
    if (!profileTarget || !profileTarget.photoPath) return
    setPhotoBusy(true)
    try {
      await api(`/api/students/${profileTarget.id}/photo`, { method: 'DELETE' })
      setProfileTarget((prev) => (prev ? { ...prev, photoPath: null } : prev))
      toast({ title: 'عکس پروفایل حذف شد' })
      await invalidate()
    } catch (e) {
      toast({
        title: 'حذف عکس ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setPhotoBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await api(`/api/students/${deleteTarget.id}`, { method: 'DELETE' })
      toast({ title: `${deleteTarget.name} حذف شد` })
      setDeleteTarget(null)
      await invalidate()
    } catch (e) {
      toast({
        title: 'حذف ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    }
  }

  /** آدرس پایهٔ عمومی برای لینک‌های والدین/خانواده — اگر آدرس داخلی بود هشدار می‌دهد */
  const publicBaseOrWarn = (): string | null => {
    const base = data?.settings.publicBaseUrl ?? null
    if (!base && isInternalUrl(window.location.origin)) {
      toast({
        title: 'این لینک بیرون از برنامه باز نمی‌شود',
        description: 'آدرس عمومی برنامه را از «تنظیمات» تنظیم کن تا لینک سالم ساخته شود.',
        variant: 'destructive',
      })
      return null
    }
    return base || window.location.origin
  }

  const copyLink = useCallback(async (s: StudentWithStats) => {
    // لینک شاگرد همیشه از «آدرس عمومی» ساخته می‌شود تا روی گوشی او باز شود؛
    // فقط اگر آدرس عمومی نبود و برنامه هم از آدرس داخلی باز شده بود، جلویش را می‌گیریم
    const base = data?.settings.publicBaseUrl ?? null
    if (!base && isInternalUrl(window.location.origin)) {
      toast({
        title: 'این لینک برای شاگرد باز نمی‌شود',
        description:
          'برنامه از آدرس داخلی سرور باز است و آدرس عمومی تنظیم نشده. از «تنظیمات ← آدرس عمومی برنامه» آدرس عمومی را تنظیم کن تا لینک سالم کپی شود.',
        variant: 'destructive',
      })
      return
    }
    // دور ۲۲: توکن شاگرد از API اختصاصی و در لحظهٔ نیاز می‌آید
    const tokens = await getStudentTokens(s.id)
    if (!tokens?.token) {
      toast({ title: 'لینک ساخته نشد', description: 'توکن این شاگرد در دسترس نیست — دوباره تلاش کن', variant: 'destructive' })
      return
    }
    const url = studentPageUrl(tokens.token, base)
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      // فال‌بک برای مرورگرهای قدیمی
      const ta = document.createElement('textarea')
      ta.value = url
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.removeChild(ta)
    }
    setCopied(s.id)
    // فقط حالت همین شاگرد پاک می‌شود تا کپیِ بعدی دیرتر از موعد پاک نشود
    setTimeout(() => setCopied((c) => (c === s.id ? null : c)), 2000)
    toast({ title: 'لینک کپی شد', description: 'برای شاگرد بفرست تا تکالیفش را همانجا تحویل بدهد.' })
  }, [data, toast])

  /** اشتراک‌گذاری لینک شخصی شاگرد در واتساپ/تلگرام با پیام آماده */
  const shareLink = useCallback(async (s: StudentWithStats, via: 'whatsapp' | 'telegram') => {
    const base = data?.settings.publicBaseUrl ?? null
    if (!base && isInternalUrl(window.location.origin)) {
      toast({
        title: 'این لینک برای شاگرد باز نمی‌شود',
        description:
          'برنامه از آدرس داخلی سرور باز است و آدرس عمومی تنظیم نشده. از «تنظیمات ← آدرس عمومی برنامه» آدرس عمومی را تنظیم کن تا لینک سالم کپی شود.',
        variant: 'destructive',
      })
      return
    }
    // دور ۲۲: توکن از API اختصاصی
    const tokens = await getStudentTokens(s.id)
    if (!tokens?.token) {
      toast({ title: 'لینک ساخته نشد', description: 'توکن این شاگرد در دسترس نیست', variant: 'destructive' })
      return
    }
    const link = studentPageUrl(tokens.token, base)
    const message = buildStudentShareMessage(s.name, link)
    openShareWindow(via === 'whatsapp' ? whatsappShareUrl(message) : telegramShareUrl(message, link))
  }, [data, toast])

  /** کپی لینک گزارش والدین — فقطخواندنی برای پدر/مادر */
  const copyParentLink = useCallback(async (s: StudentWithStats) => {
    const base = data?.settings.publicBaseUrl ?? null
    if (!base && isInternalUrl(window.location.origin)) {
      toast({
        title: 'این لینک برای والدین باز نمیشود',
        description: 'آدرس عمومی برنامه را از «تنظیمات» تنظیم کن تا لینک سالم ساخته شود.',
        variant: 'destructive',
      })
      return
    }
    // دور ۲۲: توکن والد از API اختصاصی و در لحظهٔ نیاز
    const tokens = await getStudentTokens(s.id)
    if (!tokens?.parentToken) {
      toast({ title: 'لینک والدین هنوز ساخته نشده', variant: 'destructive' })
      return
    }
    const url = `${base || window.location.origin}/?p=${tokens.parentToken}`
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = url
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    toast({
      title: 'لینک گزارش والدین کپی شد',
      description: `برای پدر/مادر ${s.name} بفرست — عملکرد، جلسات و نمرهها را میبیند بدون اینکه چیزی تغییر دهد.`,
    })
  }, [data, toast])

  /** کپی لینک خانواده از روی کارت شاگرد (وقتی کلید خانوادگی دارد) */
  const copyFamilyLink = useCallback(async (s: StudentWithStats) => {
    if (!s.familyKey) return
    const base = publicBaseOrWarn()
    if (!base) return
    await copyToClipboard(`${base}/?f=${s.familyKey}`)
    const key = `${s.id}:family`
    setCopied(key)
    setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000)
    toast({
      title: 'لینک خانواده کپی شد',
      description: 'برای پدر/مادر بفرست — گزارش همهٔ فرزندان این خانواده را در یک صفحه نشان می‌دهد.',
    })
  }, [data, toast])

  /** کپی لینک خانواده از داخل دیالوگ پروفایل (از مقدار تایپ‌شده) */
  const handleCopyFamilyLink = async () => {
    const key = profileForm.familyKey.trim()
    if (!key) return
    const base = publicBaseOrWarn()
    if (!base) return
    await copyToClipboard(`${base}/?f=${key}`)
    setFamilyCopied(true)
    setTimeout(() => setFamilyCopied(false), 2000)
    toast({
      title: 'لینک خانواده کپی شد',
      description: 'گزارش همهٔ فرزندان خانواده را نشان می‌دهد — کلید را حتماً ذخیره کن تا فعال شود.',
    })
  }

  /** ارسال پیام آزاد به شاگرد (ایمیل + تلگرام) */
  const handleSendMessage = async () => {
    if (!messageTarget) return
    if (!messageForm.subject.trim() || !messageForm.body.trim()) {
      toast({ title: 'موضوع و متن پیام را بنویس', variant: 'destructive' })
      return
    }
    setMessageSending(true)
    try {
      await api('/api/messages', {
        body: {
          studentId: messageTarget.id,
          subject: messageForm.subject.trim(),
          body: messageForm.body.trim(),
        },
      })
      toast({ title: 'پیام ارسال شد', description: `برای ${messageTarget.name} فرستاده شد.` })
      setMessageTarget(null)
      setMessageForm({ subject: '', body: '' })
    } catch (e) {
      toast({
        title: 'ارسال پیام ناموفق بود',
        description: e instanceof Error ? e.message : undefined,
        variant: 'destructive',
      })
    } finally {
      setMessageSending(false)
    }
  }

  if (isLoading || !data) {
    return <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{[...Array(4)].map((_, i) => <div key={i} className="h-40 rounded-xl bg-muted animate-pulse" />)}</div>
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-bold text-lg">شاگردها</h2>
          <p className="text-sm text-muted-foreground">
            {faDigits(data.students.length)} شاگرد فعال
          </p>
        </div>
        <Button onClick={openAdd} className="gap-1.5">
          <UserPlus className="w-4 h-4" />
          شاگرد جدید
        </Button>
      </div>

      {data.students.length === 0 && (
        <Card className="rounded-xl">
          <CardContent className="py-12 text-center space-y-3">
            <p className="text-muted-foreground">هنوز شاگردی اضافه نشده</p>
            <Button onClick={openAdd} variant="outline" className="gap-1.5">
              <Plus className="w-4 h-4" />
              اولین شاگرد
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {data.students.map((s) => {
          const extras = studentExtras.get(s.id)
          return (
            <StudentCard
              key={s.id}
              student={s}
              tasks={tasksByStudent.get(s.id) ?? NO_TASKS}
              gamify={extras?.gamify ?? EMPTY_GAMIFY}
              monthPracticeMinutes={extras?.monthPracticeMinutes ?? 0}
              linkCopied={copied === s.id}
              familyCopied={copied === `${s.id}:family`}
              openEdit={openEdit}
              onDelete={requestDelete}
              onCopyLink={copyLink}
              onCopyParentLink={copyParentLink}
              onCopyFamilyLink={copyFamilyLink}
              onShare={shareLink}
              onQr={requestQr}
              onProfile={openProfile}
              onMessage={requestMessage}
              onChat={setChatTarget}
              onReport={requestReport}
            />
          )
        })}
      </div>

      {/* دیالوگ افزودن/ویرایش */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle>{editingId ? 'ویرایش شاگرد' : 'شاگرد جدید'}</DialogTitle>
            <DialogDescription>
              ایمیلش را حتماً وارد کن تا چک‌لیست تکالیف برایش ارسال شود.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="st-name">نام و نام خانوادگی</Label>
              <Input
                id="st-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="مثلاً: سارا احمدی"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="st-email">ایمیل</Label>
                <Input
                  id="st-email"
                  type="email"
                  dir="ltr"
                  className="text-left"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="student@gmail.com"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="st-level">سطح</Label>
                <Input
                  id="st-level"
                  value={form.level}
                  onChange={(e) => setForm({ ...form, level: e.target.value })}
                  placeholder="A1.2، A2، B1…"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="st-notes">یادداشت</Label>
              <Textarea
                id="st-notes"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="مثلاً: سه‌شنبه‌ها ساعت ۱۷ — برای آزمون DELE آماده می‌شود"
                rows={2}
                maxLength={1000}
              />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={handleSave} disabled={saving} className="gap-1.5">
              {saving ? 'در حال ذخیره…' : editingId ? 'ذخیره تغییرات' : 'افزودن شاگرد'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* دیالوگ پروفایل کامل شاگرد */}
      <Dialog open={Boolean(profileTarget)} onOpenChange={(open) => !open && setProfileTarget(null)}>
        <DialogContent dir="rtl" className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>پروفایل {profileTarget?.name}</DialogTitle>
            <DialogDescription>
              وضعیت، هدف‌ها و راه‌های تماس — جدا از اطلاعات پایه در «ویرایش».
            </DialogDescription>
          </DialogHeader>
          {profileTarget && (
            <div className="space-y-3">
              {/* عکس پروفایل */}
              <div className="flex items-center gap-4">
                <div className="relative shrink-0">
                  <StudentAvatar student={profileTarget} size={72} />
                  {photoBusy && (
                    <div className="absolute inset-0 rounded-full bg-background/70 flex items-center justify-center">
                      <Loader2 className="w-5 h-5 animate-spin text-primary" />
                    </div>
                  )}
                </div>
                <div className="space-y-2 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => photoInputRef.current?.click()}
                      disabled={photoBusy}
                    >
                      <Camera className="w-3.5 h-3.5" />
                      آپلود عکس
                    </Button>
                    {profileTarget.photoPath && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        onClick={handlePhotoDelete}
                        disabled={photoBusy}
                        aria-label="حذف عکس پروفایل"
                        title="حذف عکس"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">JPG یا PNG یا WebP — حداکثر ۴ مگابایت</p>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null
                      e.target.value = ''
                      if (f) void handlePhotoUpload(f)
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>وضعیت</Label>
                  <Select
                    value={profileForm.status}
                    onValueChange={(v) => setProfileForm({ ...profileForm, status: v })}
                  >
                    <SelectTrigger id="st-status" className="w-full">
                      <SelectValue placeholder="وضعیت شاگرد" />
                    </SelectTrigger>
                    <SelectContent>
                      {STUDENT_STATUSES.map((st) => (
                        <SelectItem key={st} value={st}>{STUDENT_STATUS_LABELS[st]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="st-birth-year">سال تولد</Label>
                  <Input
                    id="st-birth-year"
                    inputMode="numeric"
                    value={profileForm.birthYear}
                    onChange={(e) => setProfileForm({ ...profileForm, birthYear: e.target.value })}
                    placeholder="مثلاً: ۱۳۸۵"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="st-birthday">تولد (ماه/روز شمسی)</Label>
                  <Input
                    id="st-birthday"
                    inputMode="numeric"
                    value={profileForm.birthday}
                    onChange={(e) => setProfileForm({ ...profileForm, birthday: e.target.value })}
                    placeholder="مثلاً: ۳/۱۲ — برای پیام تبریک خودکار"
                  />
                </div>
              </div>

              {/* ——— دسترسی‌های تفصیلی شاگرد (نسخهٔ ۱۴) — ربات و وب هم‌زمان ——— */}
              <div className="rounded-lg border bg-muted/30 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-bold">🔐 دسترسی‌های این شاگرد</Label>
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => {
                        const all: PermMap = {}
                        for (const d of STUDENT_PERM_DEFS) all[d.key] = true
                        setProfilePerms(all)
                      }}
                    >
                      همه روشن
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[11px]"
                      onClick={() => {
                        const all: PermMap = {}
                        for (const d of STUDENT_PERM_DEFS) all[d.key] = false
                        setProfilePerms(all)
                      }}
                    >
                      همه خاموش
                    </Button>
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  بخش خاموش‌شده هم از منوی ربات و هم از صفحهٔ شخصی‌اش حذف می‌شود — با «ذخیرهٔ پروفایل» اعمال می‌شود.
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {STUDENT_PERM_DEFS.map((d) => {
                    const on = profilePerms[d.key] !== false
                    return (
                      <button
                        key={d.key}
                        type="button"
                        onClick={() => setProfilePerms({ ...profilePerms, [d.key]: !on })}
                        className={cn(
                          'flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-[12px] transition-colors text-right',
                          on
                            ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/60'
                            : 'border-muted bg-background text-muted-foreground opacity-70'
                        )}
                        title={d.desc}
                      >
                        <span className={on ? 'text-emerald-600' : 'text-muted-foreground'}>{on ? '✅' : '🛑'}</span>
                        <span className="truncate">{d.label.replace(/^[^\s]+\s/, '')}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="st-goal">هدف یادگیری</Label>
                <Input
                  id="st-goal"
                  value={profileForm.goal}
                  onChange={(e) => setProfileForm({ ...profileForm, goal: e.target.value })}
                  placeholder="مثلاً: قبولی آزمون DELE B1 تا تابستان"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="st-materials">منابع درسی</Label>
                <Input
                  id="st-materials"
                  value={profileForm.materials}
                  onChange={(e) => setProfileForm({ ...profileForm, materials: e.target.value })}
                  placeholder="مثلاً: Aula Internacional 4، پادکست Notes in Spanish"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="st-monthly-goal">هدف تمرین ماهانه (دقیقه)</Label>
                <Input
                  id="st-monthly-goal"
                  inputMode="numeric"
                  value={profileForm.monthlyGoalMinutes}
                  onChange={(e) => setProfileForm({ ...profileForm, monthlyGoalMinutes: e.target.value })}
                  placeholder="مثلاً: 600"
                />
              </div>

              {/* ——— تلگرام: آیدی عددی + ارسال پیام مستقیم ——— */}
              <div className="rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50/60 dark:bg-sky-950/30 p-3 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-sky-800 dark:text-sky-300">
                    <Send className="w-4 h-4 -rotate-45" />
                    پیام مستقیم تلگرام
                  </div>
                  <div className="flex items-center gap-1.5">
                    {profileForm.telegramChatId.trim() && (
                      <Badge variant="outline" className="text-[10px] gap-1 border-sky-200 bg-white text-sky-700 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800">
                        شاگرد وصل
                      </Badge>
                    )}
                    {profileForm.parentChatId.trim() && (
                      <Badge variant="outline" className="text-[10px] gap-1 border-emerald-200 bg-white text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800">
                        والد وصل
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-1">
                      <Label htmlFor="st-tg-chat" className="text-xs">آیدی عددی شاگرد</Label>
                      {profileForm.telegramChatId.trim() && (
                        <button
                          type="button"
                          onClick={copyStudentTelegramId}
                          className="text-[10px] text-sky-700 dark:text-sky-300 hover:underline inline-flex items-center gap-1 shrink-0"
                        >
                          {tgIdCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          {tgIdCopied ? 'کپی شد' : 'کپی'}
                        </button>
                      )}
                    </div>
                    <Input
                      id="st-tg-chat"
                      dir="ltr"
                      inputMode="numeric"
                      className="text-left font-mono text-xs bg-white dark:bg-background"
                      value={profileForm.telegramChatId}
                      onChange={(e) => setProfileForm({ ...profileForm, telegramChatId: faToEnDigits(e.target.value).replace(/\s+/g, '') })}
                      placeholder="مثلاً: 123456789"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="st-parent-chat" className="text-xs">آیدی عددی والدین</Label>
                    <Input
                      id="st-parent-chat"
                      dir="ltr"
                      inputMode="numeric"
                      className="text-left font-mono text-xs bg-white dark:bg-background"
                      value={profileForm.parentChatId}
                      onChange={(e) => setProfileForm({ ...profileForm, parentChatId: faToEnDigits(e.target.value).replace(/\s+/g, '') })}
                      placeholder="مثلاً: 123456789"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground leading-5">
                  ربات فقط برای آیدی‌های ثبت‌شدهٔ همین کلاس فعال است. شاگرد یک بار به ربات پیام می‌دهد و عددش را از{' '}
                  <span dir="ltr" className="font-mono">/myid</span> برایت می‌فرستد؛ همین‌جا واردش کن و «ذخیرهٔ پروفایل» را بزن —
                  پیام «فعال شدی» خودکار برایش می‌رود و همه‌چیز (تکالیف، تایید وقت کلاس، زمان تمرین، پیام آزاد) از همان لحظه کار می‌کند.
                  غریبه‌ها هم فقط همین عددشان را می‌بینند و پاسخ دیگری نمی‌گیرند.
                </p>

                {/* سازندهٔ پیام مستقیم */}
                <div className="space-y-2 pt-1 border-t border-sky-200/70 dark:border-sky-900">
                  <div className="flex flex-wrap gap-1.5">
                    {TG_QUICK_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() => {
                          setTgDraftSubject(tpl.subject)
                          setTgDraft(profileTarget ? tpl.body.replace(/\{name\}/g, profileTarget.name) : tpl.body)
                        }}
                        className="text-[11px] rounded-full border border-sky-200 dark:border-sky-800 bg-white dark:bg-sky-950/60 px-2.5 py-1 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900 transition-colors"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                  <Input
                    value={tgDraftSubject}
                    onChange={(e) => setTgDraftSubject(e.target.value)}
                    placeholder="موضوع پیام (مثلاً: یادآوری تکلیف)"
                    className="bg-white dark:bg-background text-sm"
                  />
                  <Textarea
                    value={tgDraft}
                    onChange={(e) => setTgDraft(e.target.value)}
                    placeholder="متن پیامت به شاگرد… (قالب‌های بالا را هم می‌توانی بزنی و ویرایش کنی)"
                    rows={4}
                    maxLength={4000}
                    className="bg-white dark:bg-background text-sm leading-7"
                  />
                  <div className="flex flex-wrap items-center gap-2 justify-between">
                    <div className="flex items-center gap-1 rounded-lg border border-sky-200 dark:border-sky-800 bg-white dark:bg-sky-950/60 p-0.5">
                      {([
                        { v: 'student', label: 'شاگرد' },
                        { v: 'parent', label: 'والد' },
                        { v: 'both', label: 'هر دو' },
                      ] as const).map((opt) => (
                        <button
                          key={opt.v}
                          type="button"
                          onClick={() => setTgSendRole(opt.v)}
                          className={`text-[11px] rounded-md px-2.5 py-1 transition-colors ${
                            tgSendRole === opt.v
                              ? 'bg-sky-600 text-white'
                              : 'text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={testStudentTelegram}
                        disabled={tgTesting || tgSending || (!profileForm.telegramChatId.trim() && !profileForm.parentChatId.trim())}
                        className="gap-1.5 bg-white dark:bg-background"
                      >
                        {tgTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5 -rotate-45" />}
                        پیام آزمایشی
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={sendProfileTelegram}
                        disabled={tgSending || !tgDraft.trim()}
                        className="gap-1.5 bg-sky-600 hover:bg-sky-700 text-white"
                      >
                        {tgSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5 -rotate-45" />}
                        ارسال به تلگرام
                      </Button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="st-parent-email">ایمیل والدین</Label>
                <Input
                  id="st-parent-email"
                  type="email"
                  dir="ltr"
                  className="text-left"
                  value={profileForm.parentEmail}
                  onChange={(e) => setProfileForm({ ...profileForm, parentEmail: e.target.value })}
                  placeholder="parent@gmail.com"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="st-family-key">کلید خانوادگی</Label>
                <Input
                  id="st-family-key"
                  value={profileForm.familyKey}
                  onChange={(e) => setProfileForm({ ...profileForm, familyKey: e.target.value })}
                  placeholder="مثلاً: خانوادهٔ رضایی"
                />
                <p className="text-[11px] text-muted-foreground">
                  یک کد مشترک برای همهٔ فرزندان خانواده — لینک والدین همه را نشان می‌دهد
                </p>
              </div>

              {profileForm.familyKey.trim() && (
                <div className="rounded-lg border bg-muted/40 p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-primary shrink-0" />
                      لینک خانواده
                    </p>
                    <p className="text-[10px] text-muted-foreground truncate" dir="ltr">
                      {familyLinkUrl(profileForm.familyKey.trim(), data?.settings.publicBaseUrl ?? null)}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" className="gap-1.5 shrink-0" onClick={handleCopyFamilyLink}>
                    {familyCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    کپی
                  </Button>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button onClick={handleProfileSave} disabled={profileSaving} className="gap-1.5">
              {profileSaving ? 'در حال ذخیره…' : 'ذخیره پروفایل'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* پیام آزاد به شاگرد */}
      <Dialog
        open={Boolean(messageTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setMessageTarget(null)
            setMessageForm({ subject: '', body: '' })
          }
        }}
      >
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageCircle className="w-4 h-4 text-primary" />
              پیام به {messageTarget?.name}
            </DialogTitle>
            <DialogDescription>از طریق ایمیل و تلگرام شاگرد ارسال می‌شود.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="msg-subject">موضوع</Label>
              <Input
                id="msg-subject"
                value={messageForm.subject}
                onChange={(e) => setMessageForm({ ...messageForm, subject: e.target.value })}
                placeholder="مثلاً: نکته‌های جلسهٔ امروز"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="msg-body">متن پیام</Label>
              <Textarea
                id="msg-body"
                rows={5}
                value={messageForm.body}
                onChange={(e) => setMessageForm({ ...messageForm, body: e.target.value })}
                placeholder="پیامت را اینجا بنویس…"
                maxLength={4000}
              />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={handleSendMessage} disabled={messageSending} className="gap-1.5">
              {messageSending ? 'در حال ارسال…' : 'ارسال'}
              {!messageSending && <Send className="w-4 h-4" />}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* گفتگوی وب دوطرفه (دور ۴۵) */}
      <ChatDialog student={chatTarget} onClose={() => setChatTarget(null)} />

      {/* گزارش ماهانهٔ چاپی */}
      <MonthReportDialog student={reportTarget} onClose={closeReport} />

      {/* تأیید حذف */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle>حذف {deleteTarget?.name}؟</DialogTitle>
            <DialogDescription>
              همه جلسات و تکالیف این شاگرد هم حذف می‌شود و برنمی‌گردد.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row gap-2">
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              انصراف
            </Button>
            <Button variant="destructive" onClick={handleDelete}>
              حذف کن
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* کد QR لینک تحویل تکلیف */}
      <QrDialog
        student={qrTarget}
        publicBaseUrl={data?.settings.publicBaseUrl ?? null}
        onClose={closeQr}
      />
    </div>
  )
}

/** کارت هر شاگرد — جدا و memo شده تا تایپ کردن در دیالوگ‌ها کل لیست را دوباره رندر نکند */
interface StudentCardProps {
  student: StudentWithStats
  tasks: TaskDTO[]
  gamify: GamifyStats
  monthPracticeMinutes: number
  linkCopied: boolean
  familyCopied: boolean
  openEdit: (s: StudentWithStats) => void
  onDelete: (s: StudentWithStats) => void
  onCopyLink: (s: StudentWithStats) => void
  onCopyParentLink: (s: StudentWithStats) => void
  onCopyFamilyLink: (s: StudentWithStats) => void
  onShare: (s: StudentWithStats, via: 'whatsapp' | 'telegram') => void
  onQr: (s: StudentWithStats) => void
  onProfile: (s: StudentWithStats) => void
  onMessage: (s: StudentWithStats) => void
  onChat: (s: StudentWithStats) => void
  onReport: (s: StudentWithStats) => void
}

const StudentCard = memo(function StudentCard({
  student: s,
  tasks: studentTasks,
  gamify,
  monthPracticeMinutes: practiceMinutes,
  linkCopied: copied,
  familyCopied,
  openEdit,
  onDelete: setDeleteTarget,
  onCopyLink: copyLink,
  onCopyParentLink: copyParentLink,
  onCopyFamilyLink: copyFamilyLink,
  onShare: shareLink,
  onQr: setQrTarget,
  onProfile: openProfile,
  onMessage: setMessageTarget,
  onChat: setChatTarget,
  onReport: setReportTarget,
}: StudentCardProps) {
  const goalMinutes = s.monthlyGoalMinutes ?? 0
  const goalPercent = goalMinutes > 0 ? Math.min(100, Math.round((practiceMinutes / goalMinutes) * 100)) : 0
  return (
    <Card className="rounded-xl">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex items-start gap-3">
            <StudentAvatar student={s} size={44} />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-bold">{s.name}</h3>
                {s.level && <Badge variant="secondary" className="text-[11px]">{s.level}</Badge>}
                <span
                  className={`text-[10px] rounded-full px-2 py-0.5 ${STUDENT_STATUS_COLORS[s.status] || 'bg-muted text-muted-foreground'}`}
                  title="وضعیت شاگرد"
                >
                  {STUDENT_STATUS_LABELS[s.status] || s.status}
                </span>
                {s.telegramChatId && (
                  <Badge variant="outline" className="text-[10px] gap-1 border-sky-200 bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800" title="اعلانهای تلگرام فعال">
                    <Send className="w-2.5 h-2.5 -rotate-45" />
                    تلگرام
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground truncate mt-0.5 flex items-center gap-1">
                <Mail className="w-3 h-3 shrink-0" />
                {s.email || 'بدون ایمیل'}
              </p>
            </div>
          </div>
          <div className="flex gap-1 shrink-0">
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(s)} aria-label={`ویرایش ${s.name}`}>
              <Pencil className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-destructive"
              onClick={() => setDeleteTarget(s)}
              aria-label={`حذف ${s.name}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-muted/60 py-2">
            <p className="text-sm font-bold num">{formatHours(s.stats.totalMin / 60)}</p>
            <p className="text-[10px] text-muted-foreground">ساعت تدریس</p>
          </div>
          <div className="rounded-lg bg-muted/60 py-2">
            <p className="text-sm font-bold num">{faDigits(s.stats.sessionCount)}</p>
            <p className="text-[10px] text-muted-foreground">جلسه</p>
          </div>
          <div className="rounded-lg bg-muted/60 py-2">
            <p className="text-sm font-bold num">{faDigits(s.stats.pendingCount)}</p>
            <p className="text-[10px] text-muted-foreground">تکلیف باز</p>
          </div>
        </div>

        {/* زنجیرهٔ تمرین + امتیاز + هدف ماهانه */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className="text-[10px] inline-flex items-center gap-1 rounded-full bg-orange-100 text-orange-700 px-2 py-0.5 dark:bg-orange-950 dark:text-orange-300"
              title="زنجیرهٔ روزهای پیوستهٔ تحویل"
            >
              🔥 {faDigits(gamify.streakDays)} روز
            </span>
            <span
              className="text-[10px] inline-flex items-center gap-1 rounded-full bg-violet-100 text-violet-700 px-2 py-0.5 dark:bg-violet-950 dark:text-violet-300"
              title="امتیاز حاصل از تحویل تکالیف"
            >
              ⭐ {faDigits(gamify.points)} امتیاز
            </span>
          </div>
          {goalMinutes > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>تمرین این ماه</span>
                <span className="num">
                  {faDigits(practiceMinutes)} از {faDigits(goalMinutes)} دقیقه
                </span>
              </div>
              <Progress value={goalPercent} className="h-1.5" />
            </div>
          )}
        </div>

        <div className="flex gap-2 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            className="flex-1 gap-1.5"
            onClick={() => copyLink(s)}
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            لینک تحویل تکلیف
          </Button>
          <Button
            variant="outline"
            size="sm"
            title="کپی لینک گزارش والدین (فقطخواندنی)"
            className="gap-1.5"
            onClick={() => copyParentLink(s)}
          >
            <UsersRound className="w-3.5 h-3.5" />
            لینک والدین
          </Button>
          {s.familyKey && (
            <Button
              variant="outline"
              size="sm"
              title="کپی لینک گزارش خانواده — همهٔ فرزندان با این کلید"
              className="gap-1.5"
              onClick={() => copyFamilyLink(s)}
            >
              {familyCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Users className="w-3.5 h-3.5" />}
              لینک خانواده
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => setQrTarget(s)}
            title="کد QR لینک شاگرد — اسکن با دوربین گوشی"
          >
            <QrCode className="w-3.5 h-3.5" />
            QR
          </Button>
          <Button
            variant="outline"
            size="sm"
            title="اشتراک در واتساپ"
            className="gap-1.5 text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
            onClick={() => shareLink(s, 'whatsapp')}
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-3.5 h-3.5" aria-hidden>
              <path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.87 9.87 0 0 0 4.74 1.21c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 18.15a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.23 8.23Zm4.52-6.16c-.25-.13-1.47-.72-1.69-.8-.23-.09-.4-.13-.56.12-.17.25-.64.8-.78.97-.14.16-.29.18-.53.06-.25-.13-1.05-.39-2-1.23-.73-.66-1.23-1.47-1.38-1.72-.14-.24-.02-.38.11-.5.11-.11.25-.29.37-.43.13-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.13-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.13.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.16-.48-.29Z" />
            </svg>
          </Button>
          <Button
            variant="outline"
            size="sm"
            title="اشتراک در تلگرام"
            className="gap-1.5 text-sky-600 hover:text-sky-700 dark:text-sky-400"
            onClick={() => shareLink(s, 'telegram')}
          >
            <Send className="w-3.5 h-3.5 -rotate-45" />
          </Button>
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="secondary" size="sm" className="flex-1 gap-1.5">
                <Link2 className="w-3.5 h-3.5" />
                پرونده شاگرد
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-full sm:max-w-md p-0">
              <StudentDossier student={s} />
            </SheetContent>
          </Sheet>
        </div>

        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            className="flex-1 gap-1.5"
            onClick={() => openProfile(s)}
            title="پروفایل کامل: عکس، وضعیت، هدف‌ها و تماس والدین"
          >
            <UserRound className="w-3.5 h-3.5" />
            پروفایل
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="flex-1 gap-1.5"
            onClick={() => setMessageTarget(s)}
            title="پیام آزاد از طریق ایمیل و تلگرام"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            پیام
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="flex-1 gap-1.5"
            onClick={() => setChatTarget(s)}
            title="گفتگوی زندهٔ دوطرفه در وب — پیام‌های تلگرام هم همین‌جا جمع‌اند"
          >
            <MessagesSquare className="w-3.5 h-3.5" />
            گفتگو
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="flex-1 gap-1.5"
            onClick={() => setReportTarget(s)}
            title="گزارش چاپی همین ماه شمسی"
          >
            <FileText className="w-3.5 h-3.5" />
            گزارش ماه
          </Button>
        </div>

        {/* نمودار روند کیفیت تکالیف */}
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="w-full gap-1.5 text-muted-foreground group">
              <TrendingUp className="w-3.5 h-3.5" />
              نمودار پیشرفت
              <ChevronDown className="w-3.5 h-3.5 ms-auto transition-transform group-data-[state=open]:rotate-180" />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <QualityTrendChart tasks={studentTasks} />
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  )
})


/** آواتار شاگرد: عکس پروفایل (اگر باشد) یا حروف اول نام */
const StudentAvatar = memo(function StudentAvatar({ student, size }: { student: StudentWithStats; size: number }) {
  if (student.photoPath) {
    return (
      <img
        src={`/api/files/${student.photoPath}`}
        alt={`عکس ${student.name}`}
        className="rounded-full object-cover shrink-0 border bg-muted"
        style={{ width: size, height: size }}
      />
    )
  }
  return (
    <div
      className="rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center shrink-0 select-none"
      style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.36)) }}
      aria-hidden
    >
      {initialsOf(student.name)}
    </div>
  )
})

/** نمودار خطی روند نمرهٔ کیفیت تکالیف (۱ تا ۵) */
/**
 * نمودار خطی روند نمرهٔ کیفیت تکالیف (۱ تا ۵) — پیاده‌سازی SVG سبک.
 * قبلاً فقط برای همین یک نمودارِ کوچک، کل recharts (۳۸۸KB) در تب «شاگردها»
 * بارگذاری می‌شد؛ حالا این تب خیلی سبک‌تر و سریع‌تر باز می‌شود.
 */
const QualityTrendChart = memo(function QualityTrendChart({ tasks }: { tasks: TaskDTO[] }) {
  const series = useMemo(
    () =>
      tasks
        .filter((t) => t.submission && t.submission.quality !== null)
        .map((t) => ({
          label: formatJalali(t.submission!.submittedAt),
          value: t.submission!.quality as number,
          ts: new Date(t.submission!.submittedAt).getTime(),
        }))
        .sort((a, b) => a.ts - b.ts),
    [tasks]
  )

  if (series.length < 2) {
    return <p className="text-xs text-muted-foreground py-3 text-center">دادهٔ کافی نیست</p>
  }

  const W = 320
  const H = 120
  const PAD = { top: 10, right: 12, bottom: 14, left: 16 }
  const innerW = W - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (innerW * i) / (series.length - 1)
  const y = (v: number) => PAD.top + innerH * (1 - v / 5)
  const baseline = PAD.top + innerH
  const pts = series.map((p, i) => [x(i), y(p.value)] as const)
  const linePath = pts.map(([px, py], i) => `${i === 0 ? 'M' : 'L'} ${px.toFixed(1)} ${py.toFixed(1)}`).join(' ')
  const areaPath = `${linePath} L ${x(series.length - 1).toFixed(1)} ${baseline.toFixed(1)} L ${x(0).toFixed(1)} ${baseline.toFixed(1)} Z`

  return (
    <div className="h-[120px] pt-1" dir="ltr">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-full" role="img" aria-label="نمودار روند نمرهٔ کیفیت تکلیف‌ها" preserveAspectRatio="none">
        {/* خطوط راهنمای افقی ۱ تا ۵ */}
        {[1, 2, 3, 4, 5].map((v) => (
          <line key={v} x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="rgba(128,100,80,0.15)" strokeDasharray="3 3" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
        <path d={areaPath} fill="rgba(124,58,237,0.08)" />
        <path d={linePath} fill="none" stroke="#7c3aed" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {series.map((p, i) => (
          <g key={p.ts}>
            <circle cx={x(i)} cy={y(p.value)} r="6" fill="transparent">
              {/* tooltip بومی مرورگر — بدون کتابخانه */}
              <title>{`${p.label} — نمرهٔ کیفیت: ${faDigits(p.value)} از ۵`}</title>
            </circle>
            <circle cx={x(i)} cy={y(p.value)} r="2.5" fill="#7c3aed" pointerEvents="none" />
          </g>
        ))}
      </svg>
    </div>
  )
})

/** گزارش ماهانهٔ چاپی — خلاصهٔ ماه شمسی جاریِ یک شاگرد */
const MonthReportDialog = memo(function MonthReportDialog({ student, onClose }: { student: StudentWithStats | null; onClose: () => void }) {
  const { data } = useAppData()
  // همهٔ محاسبات ماه در یک useMemo — فقط با تغییر داده یا شاگرد، نه در هر رندر
  const r = useMemo(() => {
    const monthKey = jalaliMonthKey(new Date())
    const monthLabel = jalaliMonthLabel(monthKey)

    const sessions = student
      ? (data?.sessions || []).filter((x) => x.studentId === student.id && jalaliMonthKey(new Date(x.date)) === monthKey)
      : []
    const heldSessions = sessions.filter((x) => x.status !== 'canceled')
    const sessionMinutes = heldSessions.reduce((sum, x) => sum + x.durationMin, 0)
    const canceledThisMonth = sessions.length - heldSessions.length

    const tasks = student ? (data?.tasks || []).filter((t) => t.studentId === student.id) : []
    const createdCount = tasks.filter((t) => jalaliMonthKey(new Date(t.createdAt)) === monthKey).length
    const monthSubs = tasks
      .filter((t) => t.submission && jalaliMonthKey(new Date(t.submission.submittedAt)) === monthKey)
      .sort((a, b) => new Date(b.submission!.submittedAt).getTime() - new Date(a.submission!.submittedAt).getTime())
    const checkedCount = tasks.filter(
      (t) => t.submission?.checkedAt && jalaliMonthKey(new Date(t.submission.checkedAt)) === monthKey
    ).length

    const qualities = monthSubs
      .map((t) => t.submission?.quality ?? null)
      .filter((q): q is number => q !== null)
    const avgQuality = qualities.length > 0 ? qualities.reduce((a, b) => a + b, 0) / qualities.length : null

    const practiceMinutes = Math.round(monthSubs.reduce((sum, t) => sum + (t.submission?.practiceSeconds ?? 0), 0) / 60)
    const gamify = computeGamify(tasks)
    const goalMinutes = student?.monthlyGoalMinutes ?? 0
    const goalPercent = goalMinutes > 0 ? Math.min(100, Math.round((practiceMinutes / goalMinutes) * 100)) : null

    return { monthLabel, heldSessions, sessionMinutes, canceledThisMonth, createdCount, monthSubs, checkedCount, avgQuality, practiceMinutes, gamify, goalMinutes, goalPercent }
  }, [data, student])

  return (
    <Dialog open={Boolean(student)} onOpenChange={(open) => !open && onClose()}>
      {/* محتوای دیالوگ کلاس dk-print می‌گیرد تا هنگام چاپ فقط همین گزارش چاپ شود */}
      <DialogContent dir="rtl" className="dk-print max-w-lg max-h-[85vh] overflow-y-auto">
        <style>{MONTH_REPORT_PRINT_CSS}</style>
        {student && (
          <>
            <DialogHeader>
              <DialogTitle>گزارش ماهانهٔ {student.name} — {r.monthLabel}</DialogTitle>
              <DialogDescription>
                خلاصهٔ جلسات، تکالیف و تمرین {student.name} در {r.monthLabel} — آمادهٔ چاپ یا ذخیرهٔ PDF.
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border p-3">
                <p className="text-[10px] text-muted-foreground">جلسات این ماه</p>
                <p className="text-sm font-bold num">{faDigits(r.heldSessions.length)} جلسه</p>
                <p className="text-[11px] text-muted-foreground num">
                  {formatHours(r.sessionMinutes / 60)} ساعت
                  {r.canceledThisMonth > 0 ? ` · ${faDigits(r.canceledThisMonth)} لغو` : ''}
                </p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-[10px] text-muted-foreground">تکالیف این ماه</p>
                <p className="text-sm font-bold num">{faDigits(r.createdCount)} ایجادشده</p>
                <p className="text-[11px] text-muted-foreground num">
                  {faDigits(r.monthSubs.length)} تحویل · {faDigits(r.checkedCount)} بررسی‌شده
                </p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-[10px] text-muted-foreground">میانگین نمره این ماه</p>
                <p className="text-sm font-bold num">{r.avgQuality === null ? '—' : `${faNum(r.avgQuality)} از ۵`}</p>
                <p className="text-[11px] text-muted-foreground num">{faDigits(r.monthSubs.length)} تحویل نمره‌دار</p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-[10px] text-muted-foreground">تمرین این ماه</p>
                <p className="text-sm font-bold num">{faDigits(r.practiceMinutes)} دقیقه</p>
                {r.goalMinutes > 0 && (
                  <p className="text-[11px] text-muted-foreground num">
                    از {faDigits(r.goalMinutes)} دقیقه هدف{r.goalPercent !== null ? ` · ${faDigits(r.goalPercent)}٪` : ''}
                  </p>
                )}
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-[10px] text-muted-foreground">امتیاز</p>
                <p className="text-sm font-bold num">⭐ {faDigits(r.gamify.points)} امتیاز</p>
                <p className="text-[11px] text-muted-foreground num">سطح {faDigits(r.gamify.level)}</p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-[10px] text-muted-foreground">زنجیرهٔ تمرین</p>
                <p className="text-sm font-bold num">🔥 {faDigits(r.gamify.streakDays)} روز</p>
                <p className="text-[11px] text-muted-foreground">روزهای پیوستهٔ تحویل</p>
              </div>
            </div>

            <section className="space-y-2">
              <h4 className="text-sm font-bold">تحویل‌های این ماه</h4>
              {r.monthSubs.length === 0 ? (
                <p className="text-xs text-muted-foreground">در {r.monthLabel} تحویلی ثبت نشده است.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground border-b">
                      <th className="text-right font-medium py-2 px-2">تکلیف</th>
                      <th className="text-center font-medium py-2 px-2">نمره</th>
                      <th className="text-center font-medium py-2 px-2">تاریخ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.monthSubs.map((t) => (
                      <tr key={t.id} className="border-b last:border-0">
                        <td className="py-2 px-2">{t.title}</td>
                        <td className="py-2 px-2 text-center num">
                          {t.submission?.quality == null ? '—' : faDigits(t.submission.quality)}
                        </td>
                        <td className="py-2 px-2 text-center num">
                          {t.submission ? formatJalali(t.submission.submittedAt) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </>
        )}
        <DialogFooter className="dk-no-print">
          <Button onClick={() => window.print()} className="gap-1.5">
            <Printer className="w-4 h-4" />
            چاپ / ذخیرهٔ PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

/** پرونده کامل هر شاگرد: جلسات + تکالیف */
const StudentDossier = memo(function StudentDossier({ student }: { student: StudentWithStats }) {
  const { data } = useAppData()
  const invalidate = useInvalidate()
  const { toast } = useToast()
  const sessions = useMemo(
    () => (data?.sessions || []).filter((s) => s.studentId === student.id),
    [data, student]
  )
  const tasks = useMemo(
    () => (data?.tasks || []).filter((t) => t.studentId === student.id),
    [data, student]
  )
  const [confirmSending, setConfirmSending] = useState<string | null>(null)

  /** تغییر وضعیت جلسه: برگزار ← لغو ← جبرانی ← برگزار */
  const cycleSessionStatus = async (s: SessionDTO) => {
    const next = s.status === 'held' ? 'canceled' : s.status === 'canceled' ? 'makeup' : 'held'
    try {
      await api(`/api/sessions/${s.id}`, { method: 'PATCH', body: { status: next } })
      toast({ title: `جلسه ${formatJalali(s.date)}: ${SESSION_STATUS_LABELS[next]}` })
      await invalidate()
    } catch (e) {
      toast({ title: 'تغییر وضعیت ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    }
  }

  /** ارسال درخواست تایید وقت کلاس به تلگرام شاگرد */
  const sendConfirmRequest = async (s: SessionDTO) => {
    setConfirmSending(s.id)
    try {
      await api(`/api/sessions/${s.id}/confirm`, { body: { action: 'send' } })
      toast({
        title: 'کارت تایید در تلگرام فرستاده شد',
        description: `${student.name} با دکمه تایید/رد می‌کند — نتیجه همین‌جا ثبت می‌شود.`,
      })
      await invalidate()
    } catch (e) {
      toast({ title: 'ارسال ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setConfirmSending(null)
    }
  }

  return (
    <div className="flex flex-col h-full">
      <SheetHeader className="p-4 border-b">
        <SheetTitle className="flex items-center gap-2">
          {student.name}
          {student.level && <Badge variant="secondary">{student.level}</Badge>}
        </SheetTitle>
        <SheetDescription>
          {formatDuration(student.stats.totalMin)} تدریس در {faDigits(student.stats.sessionCount)} جلسه
          {student.stats.avgQuality !== null && ` · میانگین کیفیت تکلیف: ${faDigits(student.stats.avgQuality)} از ۵`}
        </SheetDescription>
      </SheetHeader>
      <ScrollArea className="flex-1">
        <div className="p-4 space-y-4" dir="rtl">
          {student.notes && (
            <p className="text-xs text-muted-foreground bg-muted/60 rounded-lg p-3">{student.notes}</p>
          )}

          <section>
            <h4 className="text-sm font-bold mb-2">جلسات</h4>
            <div className="space-y-2">
              {sessions.length === 0 && <p className="text-xs text-muted-foreground">جلسه‌ای ثبت نشده</p>}
              {sessions.map((s) => {
                const isFuture = new Date(s.date).getTime() > Date.now()
                const canAskConfirm = isFuture && student.telegramChatId && data?.settings.telegramConfigured
                return (
                <div key={s.id} className="rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{formatJalali(s.date)} — {relativeDayLabel(s.date)}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => cycleSessionStatus(s)}
                        title="تغییر وضعیت جلسه (برگزار/لغو/جبرانی)"
                        className={`text-[11px] rounded-full px-2 py-0.5 transition-colors hover:opacity-80 ${SESSION_STATUS_COLORS[s.status] || ''}`}
                      >
                        {SESSION_STATUS_LABELS[s.status] || s.status} — تغییر
                      </button>
                      {s.status !== 'canceled' && (
                        <span className="text-primary font-medium">{formatDuration(s.durationMin)}</span>
                      )}
                    </div>
                  </div>
                  <p className="text-sm mt-1.5">{s.topics}</p>
                  {s.notes && <p className="text-xs text-muted-foreground mt-1">{s.notes}</p>}

                  {/* ——— تایید وقت کلاس از تلگرام ——— */}
                  {s.confirmStatus && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant="outline"
                        className={`text-[10px] gap-1 ${
                          s.confirmStatus === 'confirmed'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800'
                            : s.confirmStatus === 'pending'
                              ? 'border-amber-200 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800'
                              : s.confirmStatus === 'rejected'
                                ? 'border-rose-200 bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300 dark:border-rose-800'
                                : 'border-sky-200 bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800'
                        }`}
                      >
                        {s.confirmStatus === 'confirmed'
                          ? '✅ تاییدِ شاگرد'
                          : s.confirmStatus === 'pending'
                            ? '⏳ منتظر تایید شاگرد'
                            : s.confirmStatus === 'rejected'
                              ? '❌ شاگرد نمی‌تواند بیاید'
                              : '🔄 پیشنهاد زمان دیگر'}
                      </Badge>
                      {s.confirmStatus === 'resched' && s.confirmNote && (
                        <span className="text-[11px] text-muted-foreground">«{s.confirmNote}»</span>
                      )}
                    </div>
                  )}
                  {canAskConfirm && (
                    <Button
                      size="sm"
                      variant={s.confirmStatus ? 'outline' : 'secondary'}
                      className="mt-2 h-7 gap-1.5 text-xs"
                      onClick={() => sendConfirmRequest(s)}
                      disabled={confirmSending === s.id}
                    >
                      {confirmSending === s.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                      {s.confirmStatus ? 'ارسال دوباره برای تایید' : 'تایید وقت از شاگرد (ربات)'}
                    </Button>
                  )}
                </div>
                )
              })}
            </div>
          </section>

          <section>
            <h4 className="text-sm font-bold mb-2">تکالیف</h4>
            <div className="space-y-2">
              {tasks.length === 0 && <p className="text-xs text-muted-foreground">تکلیفی ثبت نشده</p>}
              {tasks.map((t) => (
                <div key={t.id} className="rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">{t.title}</p>
                    <div className="flex items-center gap-1.5">
                      {t.timeSpentMin != null && (
                        <Badge
                          variant="outline"
                          className="text-[10px] gap-1 border-teal-200 bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300 dark:border-teal-800"
                          title={`اعلامِ خودِ شاگرد از تلگرام${t.timeReportedAt ? ` — ${formatJalali(t.timeReportedAt)}` : ''}`}
                        >
                          ⏱ {faDigits(t.timeSpentMin)} دقیقه
                        </Badge>
                      )}
                      <Badge
                        variant="outline"
                        className={
                          t.status === 'checked'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800'
                            : t.status === 'submitted'
                              ? 'border-teal-200 bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300 dark:border-teal-800'
                              : 'border-amber-200 bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800'
                        }
                      >
                        {t.status === 'checked' ? 'بررسی شد' : t.status === 'submitted' ? 'تحویل داده' : 'در انتظار'}
                      </Badge>
                    </div>
                  </div>
                  <ul className="mt-2 space-y-1">
                    {t.items.map((i) => (
                      <li key={i.id} className={`text-xs flex items-center gap-1.5 ${i.done ? 'text-muted-foreground line-through' : ''}`}>
                        <span className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[9px] ${i.done ? 'bg-primary text-primary-foreground border-primary' : 'border-input'}`}>
                          {i.done ? '✓' : ''}
                        </span>
                        {i.text}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        </div>
      </ScrollArea>
    </div>
  )
})
