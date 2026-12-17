'use client'

import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AppErrorBoundary } from '@/components/error-boundary'
import Student360View from '@/components/teacher/student-360-view'

export default function Student360Page() {
  const [qc] = useState(() => new QueryClient())
  return (
    <QueryClientProvider client={qc}>
      {/* دور ۳۳ (مرحلهٔ ۳۰ ممیزی) — بدون مرز خطا، یک رندر خراب صفحهٔ سفید می‌ساخت */}
      <AppErrorBoundary>
        <Student360View />
      </AppErrorBoundary>
    </QueryClientProvider>
  )
}
