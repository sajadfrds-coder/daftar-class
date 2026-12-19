import * as React from "react"

const MOBILE_BREAKPOINT = 768

/**
 * دور ۵۱ — به‌جای «setState داخل افکتِ mount» از الگوی رسمیِ
 * «شاید به افکت نیاز نداشته باشید» استفاده می‌کنیم: خواندنِ استورِ بیرونی
 * (پهنا/مدیاکوئری) با useSyncExternalStore — بدون افکتِ mount.
 * اسنپ‌شات سرور false است و مرورگر بعد از هیدریشن مقدار واقعی را می‌گیرد.
 */
function subscribe(onChange: () => void) {
  const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
  mql.addEventListener("change", onChange)
  return () => mql.removeEventListener("change", onChange)
}

export function useIsMobile() {
  return React.useSyncExternalStore(
    subscribe,
    () => window.innerWidth < MOBILE_BREAKPOINT,
    () => false
  )
}
