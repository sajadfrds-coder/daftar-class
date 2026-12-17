import { createHash, timingSafeEqual } from 'crypto'

/**
 * مقایسهٔ زمان-ثابت دو مقدار رمزی (دور ۲۳).
 *
 * چرا هش؟ چون timingSafeEqual نیازمند طول برابر بافرهاست؛ با هش کردن هر دو
 * مقدار، طول همیشه ۳۲ بایت می‌شود و زمان مقایسه به طول ورودی وابسته نمی‌ماند.
 * مقدار خالی/نامعتبر همیشه false برمی‌گرداند (fail-closed).
 */
export function secureCompare(a: unknown, b: unknown): boolean {
  const sa = typeof a === 'string' ? a : ''
  const sb = typeof b === 'string' ? b : ''
  if (!sa || !sb) return false
  const ha = createHash('sha256').update(sa, 'utf8').digest()
  const hb = createHash('sha256').update(sb, 'utf8').digest()
  return timingSafeEqual(ha, hb)
}
