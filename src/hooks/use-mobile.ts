import * as React from "react"

const MOBILE_BREAKPOINT = 768

/** اشتراک در تغییرِ viewport — فقط در سمت کلاینت فراخوانی می‌شود */
function subscribe(callback: () => void) {
  const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
  mql.addEventListener("change", callback)
  return () => mql.removeEventListener("change", callback)
}

export function useIsMobile() {
  // دور ۵۱ — مهاجرت از setState-در-افکت به useSyncExternalStore (الگوی رسمی React
  // برای media query): نه سرکوبِ قاعده، نه رندرِ اضافه؛ نتیجهٔ اولیه در SSR/hydration
  // «undefined» می‌ماند و بلافاصله پس از هیدریشن به مقدار واقعی همگرا می‌شود.
  const isMobile = React.useSyncExternalStore(
    subscribe,
    () => window.innerWidth < MOBILE_BREAKPOINT,
    () => undefined,
  )

  return !!isMobile
}
