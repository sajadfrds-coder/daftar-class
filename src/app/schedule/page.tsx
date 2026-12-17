'use client'

import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppErrorBoundary } from '@/components/error-boundary'
import ScheduleView from '@/components/teacher/schedule-view'

export default function SchedulePage() {
  const [qc] = useState(() => new QueryClient())
  return (
    <QueryClientProvider client={qc}>
      {/* دور ۳۳ (مرحلهٔ ۳۰ ممیزی) — بدون مرز خطا، یک رندر خراب صفحهٔ سفید می‌ساخت */}
      <AppErrorBoundary>
        <ScheduleView />
      </AppErrorBoundary>
    </QueryClientProvider>
  )
}
