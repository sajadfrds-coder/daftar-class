/**
 * مرحلهٔ ۲۹ ممیزی — ai.ts (۳۴۵۹→~۳۲۰۰ خط) تکه می‌شود؛ این ماژول اول:
 * toggleهای تنظیماتِ AI که در ai.ts میان کد موتور نشسته بودند.
 * ai.ts همان‌ها را re-export می‌کند تا importهای موجود بی‌تغییر بمانند.
 */
import { getSetting, setSetting } from './settings'

export type Autonomy = 'suggest' | 'auto'

export async function getAutonomy(): Promise<Autonomy> {
  return (await getSetting<Autonomy>('aiAutonomy')) === 'auto' ? 'auto' : 'suggest'
}

export async function setAutonomy(v: Autonomy): Promise<void> {
  await setSetting('aiAutonomy', v)
}

export async function getDailyLimit(): Promise<number> {
  return (await getSetting<number>('aiDailyLimit')) ?? 100
}

export async function setDailyLimit(n: number): Promise<void> {
  await setSetting('aiDailyLimit', Math.max(1, Math.round(n)))
}
