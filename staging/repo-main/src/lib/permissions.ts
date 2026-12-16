import { db } from '@/lib/db'
import {
  STUDENT_PERM_DEFS,
  TEACHER_PERM_DEFS,
  parsePerms,
  serializePerms,
  permList,
  type PermMap,
  type PermDef,
} from '@/lib/perm-defs'

/**
 * ————————————————————————————————————————————————
 *  دسترسی‌های تفصیلی هر کاربر — نسخهٔ ۱۴ (دسامبر ۲۰۲۶)
 * ————————————————————————————————————————————————
 *  استاد می‌تواند برای «هر شاگرد» و «هر استادِ همکار» تعیین کند به کدام
 *  بخش‌ها دسترسی داشته باشد — هم در ربات تلگرام هم در وب‌سایت.
 *
 *  ذخیره: JSON در ستون permissions (null = همه چیز فعال).
 *  منطق: «پیش‌فرض همه‌چیز روشن» — فقط چیزهایی که صریحاً خاموش شده‌اند محدودند.
 *
 *  تعریف‌ها و ابزارهای خالص در perm-defs.ts است (بدون دیتابیس) تا
 *  کامپوننت‌های مرورگر هم بتوانند از همان‌ها استفاده کنند.
 */

export { STUDENT_PERM_DEFS, TEACHER_PERM_DEFS, parsePerms, serializePerms, permList }
export type { PermMap, PermDef }

// ————————— شاگرد —————————

export interface StudentLike { id: string; permissions?: string | null }

/** نقشهٔ دسترسی‌های یک شاگرد */
export function studentPerms(student: StudentLike | null): PermMap {
  return parsePerms(student?.permissions, STUDENT_PERM_DEFS)
}

/** آیا شاگرد به این بخش دسترسی دارد؟ */
export function studentCan(student: StudentLike | null, key: string): boolean {
  if (!student) return false
  const perms = studentPerms(student)
  return perms[key] !== false
}

/** شاگرد وصل‌شدهٔ این چت تلگرام (برای گیتِ ربات) */
export async function studentByChatId(chatId: string) {
  return db.student.findFirst({
    where: { telegramChatId: chatId, archived: false },
    select: { id: true, name: true, token: true, aiMode: true, teacherId: true, email: true, level: true, permissions: true },
  })
}

// ————————— استاد —————————

export interface TeacherLike { id: string; role?: string | null; permissions?: string | null }

/** نقشهٔ دسترسی‌های یک استاد — مالک همه‌چیز را می‌بیند */
export function teacherPerms(teacher: TeacherLike | null): PermMap {
  const perms = parsePerms(teacher?.permissions, TEACHER_PERM_DEFS)
  if (teacher?.role === 'owner') {
    for (const d of TEACHER_PERM_DEFS) perms[d.key] = true
  }
  return perms
}

/** آیا استاد به این بخش دسترسی دارد؟ (نقش viewer فقط می‌خواند) */
export function teacherCan(teacher: TeacherLike | null, key: string, opts?: { write?: boolean }): boolean {
  if (!teacher) return false
  if (opts?.write && teacher.role === 'viewer') return false
  const perms = teacherPerms(teacher)
  return perms[key] !== false
}
