'use client'

/**
 * مرز خطای فارسی — اگر یک خطای رندرِ پیش‌بینی‌نشده در هر بخشی از برنامه
 * رخ دهد، به‌جای صفحهٔ سفیدِ خاموش، پیام قابل‌فهم + دکمهٔ بارگذاری دوباره
 * نشان می‌دهد. داده‌ها محلی هستند و با رفرش دوباره از سرور می‌آیند.
 */

import { Component, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  componentDidCatch(error: Error): void {
    console.error('خطای رندر برنامه:', error)
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div dir="rtl" className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="text-center space-y-4 max-w-sm w-full">
          <div
            className="w-14 h-14 rounded-2xl bg-amber-500 text-white text-2xl font-bold flex items-center justify-center mx-auto"
            aria-hidden
          >
            !
          </div>
          <h1 className="text-lg font-bold text-foreground">یک خطای غیرمنتظره پیش آمد</h1>
          <p className="text-sm text-muted-foreground leading-7">
            در نمایش این بخش از برنامه مشکلی رخ داد.
            <br />
            معمولاً با بارگذاری دوباره صفحه حل می‌شود؛ داده‌ها از دست نمی‌روند.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="inline-flex items-center justify-center rounded-xl bg-primary text-primary-foreground px-6 py-3 text-sm font-semibold hover:opacity-90 transition-opacity"
          >
            بارگذاری دوباره
          </button>
        </div>
      </div>
    )
  }
}
