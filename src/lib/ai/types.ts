/**
 * ai/types — انواع مشترک لایهٔ AI.
 * دور ۳۴ (مرحلهٔ ۲۹ ممیزی): تفکیک ai.ts تک‌پارچه — این‌ها بین ماژول‌ها
 * مشترک‌اند و اینجا تعریف می‌شوند تا وابستگی حلقوی پیش نیاید.
 */
export type { ChatMessage } from './providers'
export type { StudentNeeds } from './memory'
export type { StudentContext } from './memory'
export type { StudentScope, ScopedHandout } from './scope'
export type { DailyGrounding, HandoutReach } from './scope'
export type { DailyFeedbackResult } from './feedback'
export type { HandoutAnalysis } from './generators'
export type { Autonomy } from './core'
export type { FeedbackStrictness } from './generators'
export type { TenseKey, ScopeFinding } from './scope'
