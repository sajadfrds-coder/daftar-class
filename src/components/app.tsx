'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppErrorBoundary } from '@/components/error-boundary'
import { useRealtimeSync } from '@/hooks/use-realtime-sync'

// بارگذاری تنبل (Lazy loading):
// صفحهٔ شاگرد فقط کد خودش را دانلود می‌کند، نه کل برنامهٔ استاد (و نه کتابخانهٔ نمودارها).
// روی اینترنت کندِ گوشی، همین تفاوت یعنی چند ثانیه زودتر باز شدن لینک.
const TeacherApp = dynamic(() => import('@/components/teacher/teacher-app'), {
  ssr: false,
  loading: () => <PageLoader label="در حال باز کردن دفتر کلاس…" />,
})

const StudentView = dynamic(() => import('@/components/student/student-view'), {
  ssr: false,
  loading: () => <PageLoader label="در حال باز کردن صفحهٔ تکالیف…" />,
})

const ParentView = dynamic(() => import('@/components/parent-view'), {
  ssr: false,
  loading: () => <PageLoader label="در حال باز کردن گزارش…" />,
})

const DriveCallback = dynamic(() => import('@/components/drive-callback'), {
  ssr: false,
  loading: () => <PageLoader label="در حال اتصال به گوگل درایو…" />,
})

// کال‌بک اتصال درایوِ شخصی شاگرد (نسخهٔ ۱۵) — با state از ربات آمده
const StudentDriveCallback = dynamic(() => import('@/components/student-drive-callback'), {
  ssr: false,
  loading: () => <PageLoader label="در حال اتصال به گوگل درایو…" />,
})

// کال‌بک اتصال Google YouTube برای ماژول Daily YouTube Assignment
// state با yt: شروع می‌شود تا از کال‌بک درایو متمایز شود
const YtDailyCallback = dynamic(() => import('@/components/yt-daily-callback'), {
  ssr: false,
  loading: () => <PageLoader label="در حال اتصال به Google YouTube…" />,
})

function PageLoader({ label }: { label: string }) {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-primary flex items-center justify-center mx-auto">
          <div className="w-7 h-7 rounded-full border-[3px] border-white/30 border-t-white animate-spin" />
        </div>
        <p className="text-sm text-muted-foreground">{label}</p>
      </div>
    </div>
  )
}

function Router() {
  const searchParams = useSearchParams()
  // سینک لحظه‌ای ربات↔سایت (۱۲): هر تغییری در دیتابیس (از ربات یا سایت) بی‌درنگ دیده می‌شود
  useRealtimeSync()
  const studentToken = searchParams.get('s')
  const parentToken = searchParams.get('p')
  const familyToken = searchParams.get('f')
  const oauthCode = searchParams.get('code')
  const oauthError = searchParams.get('error')
  // state یعنی این کال‌بک از جریانِ اتصالِ «درایو شخصی شاگرد» است (نسخهٔ ۱۵)
  const oauthState = searchParams.get('state')
  // یا از جریان اتصال «Google YouTube» است (state با yt: شروع می‌شود)

  if (studentToken) {
    return <StudentView token={studentToken} />
  }
  if (parentToken) {
    return <ParentView token={parentToken} mode="single" />
  }
  if (familyToken) {
    return <ParentView token={familyToken} mode="family" />
  }
  if (oauthCode || oauthError) {
    if (oauthState) {
      // ماژول Daily YouTube Assignment: state با yt: شروع می‌شود
      if (oauthState.startsWith('yt:')) return <YtDailyCallback code={oauthCode} state={oauthState} error={oauthError} />
      return <StudentDriveCallback code={oauthCode} state={oauthState} error={oauthError} />
    }
    return <DriveCallback code={oauthCode} error={oauthError} />
  }
  return <TeacherApp />
}

export default function App() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 2, refetchOnWindowFocus: false } },
      })
  )

  useEffect(() => {
    // ثبت سرویسورکر PWA — نصب روی گوشی با آیکون و اجرای تمامصفحه
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    }
  }, [])

  return (
    <QueryClientProvider client={queryClient}>
      <AppErrorBoundary>
        <Router />
      </AppErrorBoundary>
    </QueryClientProvider>
  )
}
