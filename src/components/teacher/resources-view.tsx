'use client'

/**
 * تب «منابع» — کتابخانهٔ مشترک فایل‌های آموزشی با جست‌وجو.
 * آپلود چندتایی با کشیدن-ورها کردن (drag & drop)؛ لینک دانلود برای شاگردها.
 */

import { useEffect, useRef, useState, type DragEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookOpen,
  Download,
  FileAudio,
  FileText,
  FileVideo,
  Image as ImageIcon,
  Link2,
  Loader2,
  Search,
  Send,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import {useCanWrite, useAppData, useInvalidate } from '@/lib/client'
import { faDigits, formatJalali } from '@/lib/jalali'
import { cn } from '@/lib/utils'
import { useConfirmAction, CONFIRM_TEXTS } from '@/components/confirm-action'
import type { ResourceDTO } from '@/lib/types'

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${faDigits(Math.round((bytes / 1024 / 1024) * 10) / 10)} MB`
  if (bytes >= 1024) return `${faDigits(Math.round(bytes / 1024))} KB`
  return `${faDigits(bytes)} بایت`
}

function typeIcon(filePath: string): React.ReactNode {
  const ext = filePath.split('.').pop()?.toLowerCase() || ''
  if (['mp3', 'm4a', 'webm', 'ogg', 'wav'].includes(ext)) return <FileAudio className="w-4 h-4 text-violet-500" />
  if (['mp4', 'mov', 'avi'].includes(ext)) return <FileVideo className="w-4 h-4 text-sky-500" />
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic'].includes(ext)) return <ImageIcon className="w-4 h-4 text-emerald-500" />
  return <FileText className="w-4 h-4 text-amber-600" />
}

export default function ResourcesView() {
  // دور ۳۳ (مرحلهٔ ۳۰) — viewer دکمه‌های مخرب/نوشتن را نمی‌بیند
  const canWriteUi = useCanWrite()
  const qc = useQueryClient()
  const invalidate = useInvalidate()
  const { toast } = useToast()
  const { data: appData } = useAppData()

  const [q, setQ] = useState('')
  // جست‌وجوی debounce شده — بدون این، با هر کلید تایپ یک درخواست به سرور می‌رفت
  const [debouncedQ, setDebouncedQ] = useState('')
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadDesc, setUploadDesc] = useState('')
  const [uploadTags, setUploadTags] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // ——— اشتراک منبع با شاگرد خاص (۸۱) ———
  const [shareTarget, setShareTarget] = useState<ResourceDTO | null>(null)
  const [shareStudentId, setShareStudentId] = useState('')
  const [shareSending, setShareSending] = useState(false)
  const students = appData?.students || []

  // تایپ در جست‌وجو فقط ۳۰۰ میلی‌ثانیه بعد از توقف به سرور می‌رود
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 300)
    return () => clearTimeout(t)
  }, [q])

  const shareResource = async () => {
    if (!shareTarget || !shareStudentId) return
    setShareSending(true)
    try {
      const r = await fetch('/api/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'shareResource', resourceId: shareTarget.id, studentId: shareStudentId }),
      })
      const j = (await r.json()) as { ok?: boolean; error?: string }
      if (!r.ok || !j.ok) throw new Error(j.error || 'ارسال ناموفق بود')
      const s = students.find((x) => x.id === shareStudentId)
      toast({ title: `منبع برای ${s?.name || 'شاگرد'} در تلگرام رفت` })
      setShareTarget(null)
    } catch (e) {
      toast({ title: 'ارسال منبع ناموفق بود', description: e instanceof Error ? e.message : undefined, variant: 'destructive' })
    } finally {
      setShareSending(false)
    }
  }

  const query = useQuery<{ resources: ResourceDTO[] }>({
    queryKey: ['resources', debouncedQ],
    queryFn: async () => {
      const r = await fetch(`/api/resources${debouncedQ ? `?q=${encodeURIComponent(debouncedQ)}` : ''}`)
      if (!r.ok) throw new Error('خطا در دریافت منابع')
      return (await r.json()) as { resources: ResourceDTO[] }
    },
    staleTime: 30_000,
  })

  const addFiles = (list: FileList | File[]) => {
    const next = [...files]
    for (const f of Array.from(list)) {
      if (next.some((x) => x.name === f.name && x.size === f.size)) continue
      next.push(f)
    }
    setFiles(next.slice(0, 10))
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files)
  }

  const removeFile = (i: number) => {
    setFiles(files.filter((_, idx) => idx !== i))
  }

  const upload = async () => {
    if (files.length === 0 || busy) return
    setBusy(true)
    let ok = 0
    for (const f of files) {
      try {
        const fd = new FormData()
        fd.append('file', f)
        fd.append('title', uploadTitle || f.name)
        fd.append('description', uploadDesc)
        fd.append('tags', uploadTags)
        const r = await fetch('/api/resources', { method: 'POST', body: fd })
        if (r.ok) ok += 1
      } catch {
        // فایل بعدی ادامه می‌یابد
      }
    }
    setBusy(false)
    if (ok > 0) {
      toast({
        title: ok === files.length ? 'همهٔ فایل‌ها آپلود شد' : `${faDigits(ok)} از ${faDigits(files.length)} فایل آپلود شد`,
        description: 'در کتابخانهٔ منابع در دسترس شاگردهاست',
      })
      setFiles([])
      setUploadTitle('')
      setUploadDesc('')
      setUploadTags('')
      await invalidate()
      qc.invalidateQueries({ queryKey: ['resources'] })
    } else {
      toast({ title: 'آپلود ناموفق بود', variant: 'destructive' })
    }
  }

  const confirmAct = useConfirmAction()
  const remove = async (id: string) => {
    if (deletingId) return
    setDeletingId(id)
    try {
      const r = await fetch(`/api/resources?id=${id}`, { method: 'DELETE' })
      if (r.ok) {
        toast({ title: 'منبع حذف شد' })
        qc.invalidateQueries({ queryKey: ['resources'] })
      }
    } finally {
      setDeletingId(null)
    }
  }

  const resources = query.data?.resources ?? []

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      {/* ——— آپلود ——— */}
      <Card className="rounded-xl">
        <CardContent className="space-y-3">
          <h2 className="font-bold text-sm flex items-center gap-2">
            <UploadCloud className="w-4 h-4 text-primary" />
            افزودن منبع — جزوه، صوت، ویدئو…
          </h2>

          {/* ناحیهٔ کشیدن-ورها کردن */}
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            onClick={() => inputRef.current?.click()}
            className={cn(
              'rounded-xl border-2 border-dashed cursor-pointer transition-colors py-8 px-4 text-center',
              dragOver ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40'
            )}
          >
            <UploadCloud className={cn('w-8 h-8 mx-auto mb-2', dragOver ? 'text-primary' : 'text-muted-foreground/50')} />
            <p className="text-sm font-medium">فایل‌ها را اینجا رها کن یا کلیک کن</p>
            <p className="text-xs text-muted-foreground mt-1">چندتایی هم می‌شود — PDF، صوت، ویدئو، عکس (تا ۱۰ مگابایت)</p>
            <input
              ref={inputRef}
              type="file"
              multiple
              className="hidden"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.mp3,.m4a,.webm,.ogg,.mp4,.txt,.docx,.xlsx,.zip"
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files)
                e.target.value = ''
              }}
            />
          </div>

          {files.length > 0 && (
            <div className="space-y-1.5">
              {files.map((f, i) => (
                <div key={i} className="flex items-center gap-2 rounded-lg border px-3 py-2">
                  {typeIcon(f.name)}
                  <span className="text-xs truncate flex-1">{f.name}</span>
                  <span className="text-[10px] text-muted-foreground num shrink-0">{formatSize(f.size)}</span>
                  <button onClick={() => removeFile(i)} className="text-muted-foreground hover:text-destructive" aria-label="حذف">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <div className="grid sm:grid-cols-2 gap-2">
                <Input
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="عنوان (اختیاری — پیش‌فرض: نام فایل)"
                  className="h-9 text-xs"
                />
                <Input
                  value={uploadTags}
                  onChange={(e) => setUploadTags(e.target.value)}
                  placeholder="برچسب‌ها: گرامر، واژگان، شنیداری…"
                  className="h-9 text-xs"
                />
              </div>
              <Textarea
                value={uploadDesc}
                onChange={(e) => setUploadDesc(e.target.value)}
                placeholder="توضیح برای شاگرد (اختیاری)"
                className="min-h-16 text-xs"
              />
              <Button onClick={upload} disabled={busy} className="gap-1.5 w-full">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}
                آپلود {files.length > 1 ? `${faDigits(files.length)} فایل` : 'فایل'}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ——— جست‌وجو ——— */}
      <div className="relative">
        <Search className="w-4 h-4 text-muted-foreground absolute right-3 top-1/2 -translate-y-1/2" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="جست‌وجو در عنوان، توضیح و برچسب‌ها…"
          className="pr-9 rounded-xl"
        />
      </div>

      {/* ——— لیست ——— */}
      {query.isLoading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="w-6 h-6 text-primary animate-spin" />
        </div>
      ) : resources.length === 0 ? (
        <Card className="rounded-xl">
          <CardContent className="py-10 text-center text-muted-foreground text-sm space-y-2">
            <BookOpen className="w-8 h-8 mx-auto opacity-30" />
            <p>{q ? 'چیزی پیدا نشد' : 'هنوز منبعی اضافه نشده — اولین جزوه را آپلود کن'}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {resources.map((r) => (
            <div key={r.id} className="rounded-xl border bg-card p-3.5 flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-muted flex items-center justify-center shrink-0">
                {typeIcon(r.filePath)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium leading-5 truncate" title={r.title}>{r.title}</p>
                {r.description && (
                  <p className="text-xs text-muted-foreground leading-5 line-clamp-2">{r.description}</p>
                )}
                <div className="flex items-center gap-2 flex-wrap mt-1">
                  {r.tags &&
                    r.tags
                      .split(/[,،]/)
                      .map((t) => t.trim())
                      .filter(Boolean)
                      .slice(0, 4)
                      .map((t, i) => (
                        <Badge key={i} variant="secondary" className="text-[10px] font-normal">
                          {t}
                        </Badge>
                      ))}
                  <span className="text-[10px] text-muted-foreground num">
                    {formatSize(r.sizeBytes)} · {formatJalali(r.createdAt)}
                  </span>
                </div>
              </div>
              <div className="flex flex-col gap-1 shrink-0">
                <a
                  href={`/api/files/${r.filePath}?download=1`}
                  className="w-8 h-8 rounded-lg border flex items-center justify-center text-muted-foreground hover:bg-accent transition-colors"
                  title="دانلود"
                >
                  <Download className="w-4 h-4" />
                </a>
                <button
                  onClick={() => {
                    setShareTarget(r)
                    setShareStudentId('')
                  }}
                  className="w-8 h-8 rounded-lg border flex items-center justify-center text-muted-foreground hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/40 transition-colors"
                  title="اشتراک با شاگرد در تلگرام"
                >
                  <Send className="w-4 h-4 -rotate-45" />
                </button>
                <button
                  onClick={() => canWriteUi && confirmAct({ ...CONFIRM_TEXTS.deleteResource, onOk: () => remove(r.id) })}
                  disabled={deletingId === r.id}
                  className="w-8 h-8 rounded-lg border flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50"
                  title="حذف"
                >
                  {deletingId === r.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="text-center text-xs text-muted-foreground leading-6">
        شاگردها این منابع را در صفحهٔ خودشان (بخش «کتابخانه») با جست‌وجو می‌بینند و با دستور <code>/biblioteca</code> در تلگرام هم می‌گیرند.
        <br />
        <span className="inline-flex items-center gap-1">
          <Link2 className="w-3 h-3" />
          لینک اشتراک منبع هم از همان صفحه قابل کپی است.
        </span>
      </p>

      {/* ——— دیالوگ اشتراک منبع با شاگرد (۸۱) ——— */}
      <Dialog open={Boolean(shareTarget)} onOpenChange={(open) => !open && setShareTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>اشتراک منبع در تلگرام</DialogTitle>
            <DialogDescription>
              «{shareTarget?.title}» مستقیم به گفتگوی تلگرام شاگرد فرستاده می‌شود.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {students.length === 0 ? (
              <p className="text-sm text-muted-foreground">شاگردی ثبت نشده است.</p>
            ) : (
              <div className="max-h-60 overflow-y-auto space-y-1">
                {students.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setShareStudentId(s.id)}
                    className={cn(
                      'w-full text-right rounded-lg border px-3 py-2 text-sm transition-colors',
                      shareStudentId === s.id ? 'border-primary bg-primary/10' : 'hover:bg-accent'
                    )}
                  >
                    {s.name}
                    <span className="text-xs text-muted-foreground mr-2">
                      {s.telegramChatId ? 'وصل است' : 'تلگرام وصل نیست'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShareTarget(null)}>
              انصراف
            </Button>
            <Button onClick={shareResource} disabled={!shareStudentId || shareSending}>
              {shareSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 -rotate-45" />}
              ارسال
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
