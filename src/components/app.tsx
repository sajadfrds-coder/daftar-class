'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import TeacherApp from '@/components/teacher/teacher-app'
import StudentView from '@/components/student/student-view'
import DriveCallback from '@/components/drive-callback'

function Router() {
  const searchParams = useSearchParams()
  const studentToken = searchParams.get('s')
  const oauthCode = searchParams.get('code')
  const oauthError = searchParams.get('error')

  if (studentToken) {
    return <StudentView token={studentToken} autoItemId={searchParams.get('item')} />
  }
  if (oauthCode || oauthError) {
    return <DriveCallback code={oauthCode} error={oauthError} />
  }
  return <TeacherApp />
}

export default function App() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
      })
  )

  return (
    <QueryClientProvider client={queryClient}>
      <Router />
    </QueryClientProvider>
  )
}
