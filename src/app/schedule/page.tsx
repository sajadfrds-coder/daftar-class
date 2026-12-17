'use client'

import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import ScheduleView from '@/components/teacher/schedule-view'

export default function SchedulePage() {
  const [qc] = useState(() => new QueryClient())
  return (
    <QueryClientProvider client={qc}>
      <ScheduleView />
    </QueryClientProvider>
  )
}
