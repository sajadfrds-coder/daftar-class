'use client'

import { useState } from 'react'
import { useTheme } from 'next-themes'
import {
  BookOpenCheck,
  ClipboardList,
  LayoutDashboard,
  Moon,
  NotebookPen,
  Settings as SettingsIcon,
  Sun,
  Users,
} from 'lucide-react'
import { useAppData } from '@/lib/client'
import { cn } from '@/lib/utils'
import Dashboard from '@/components/teacher/dashboard'
// هر تب فقط وقتی باز شود دانلود می‌شود؛ گزارش‌ها (recharts) و ثبت کلاس (dnd-kit)
// دیگر در اولین بارگذاری دانلود نمی‌شوند — باز شدن برنامه سریع‌تر می‌شود.
import dynamic from 'next/dynamic'

const viewLoader = (
  <div className="flex items-center justify-center py-16">
    <div className="w-8 h-8 rounded-full border-4 border-primary border-t-transparent animate-spin" />
  </div>
)

const NewSession = dynamic(() => import('@/components/teacher/new-session'), {
  ssr: false,
  loading: () => viewLoader,
})
const StudentsView = dynamic(() => import('@/components/teacher/students-view'), {
  ssr: false,
  loading: () => viewLoader,
})
const TasksView = dynamic(() => import('@/components/teacher/tasks-view'), {
  ssr: false,
  loading: () => viewLoader,
})
const ReportsView = dynamic(() => import('@/components/teacher/reports-view'), {
  ssr: false,
  loading: () => viewLoader,
})
const SettingsView = dynamic(() => import('@/components/teacher/settings-view'), {
  ssr: false,
  loading: () => viewLoader,
})

export type TabId = 'dashboard' | 'new-session' | 'students' | 'tasks' | 'reports' | 'settings'

const TABS: { id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'داشبورد', icon: LayoutDashboard },
  { id: 'new-session', label: 'ثبت کلاس', icon: NotebookPen },
  { id: 'students', label: 'شاگردها', icon: Users },
  { id: 'tasks', label: 'تکالیف', icon: ClipboardList },
  { id: 'reports', label: 'گزارش‌ها', icon: BookOpenCheck },
  { id: 'settings', label: 'تنظیمات', icon: SettingsIcon },
]

export default function TeacherApp() {
  const [tab, setTab] = useState<TabId>('dashboard')
  const { data } = useAppData()
  const { theme, setTheme } = useTheme()

  const teacherName = data?.settings.teacherName || 'استاد'

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="sticky top-0 z-40 border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85">
        <div className="mx-auto max-w-6xl px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0">
              <BookOpenCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="font-bold text-lg leading-tight truncate">دفتر کلاس</h1>
              <p className="text-xs text-muted-foreground truncate">کلاس‌های زبان اسپانیایی — {teacherName}</p>
            </div>
          </div>
          <button
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            className="w-10 h-10 rounded-lg border flex items-center justify-center text-muted-foreground hover:bg-accent transition-colors"
            aria-label="تغییر حالت روشن و تاریک"
          >
            <Sun className="w-4 h-4 dark:hidden" />
            <Moon className="w-4 h-4 hidden dark:block" />
          </button>
        </div>

        <nav className="mx-auto max-w-6xl px-4 pb-3 -mt-2" aria-label="بخش‌های اصلی">
          <div className="flex gap-1.5 overflow-x-auto scrollbar-none" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  'flex items-center gap-1.5 px-3.5 h-10 rounded-lg text-sm font-medium whitespace-nowrap transition-colors shrink-0',
                  tab === t.id
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
                )}
              >
                <t.icon className="w-4 h-4" />
                {t.label}
              </button>
            ))}
          </div>
        </nav>
      </header>

      <main className="flex-1 mx-auto w-full max-w-6xl px-4 py-6">
        {tab === 'dashboard' && <Dashboard onNavigate={setTab} />}
        {tab === 'new-session' && <NewSession />}
        {tab === 'students' && <StudentsView />}
        {tab === 'tasks' && <TasksView />}
        {tab === 'reports' && <ReportsView />}
        {tab === 'settings' && <SettingsView />}
      </main>

      <footer className="mt-auto border-t bg-card">
        <div className="mx-auto max-w-6xl px-4 py-4 text-center text-xs text-muted-foreground">
          دفتر کلاس — ثبت جلسه، ارسال چک‌لیست تکلیف و پیگیری پیشرفت شاگردها
        </div>
      </footer>
    </div>
  )
}
