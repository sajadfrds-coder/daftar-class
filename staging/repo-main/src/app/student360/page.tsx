'use client'

import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Student360View from '@/components/teacher/student-360-view'

export default function Student360Page() {
  const [qc] = useState(() => new QueryClient())
  return (
    <QueryClientProvider client={qc}>
      <Student360View />
    </QueryClientProvider>
  )
}
