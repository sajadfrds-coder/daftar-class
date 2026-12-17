/**
 * ai — barrel لایهٔ هوش مصنوعی.
 *
 * دور ۳۴ (مرحلهٔ ۲۹ ممیزی): این فایل قبلاً ۳۴۳۴ خط تک‌پارچه بود و به
 * شش ماژول تفکیک شد (core/providers/memory/chat/generators/scope/feedback —
 * هرکدام زیر ۱۰۰۰ خط با مرز روشن). این barrel فقط re-export می‌کند تا
 * همهٔ importهای موجودِ `@/lib/ai` بدون تغییر کار کنند.
 */
export * from './ai/core'
export * from './ai/providers'
export * from './ai/memory'
export * from './ai/chat'
export * from './ai/generators'
export * from './ai/scope'
export * from './ai/feedback'
