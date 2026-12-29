/**
 * دور ۸۲ (گام ۴) — قفل‌های بارگذاری وبِ شاگرد:
 *
 *  مرزِ فایلِ مسیرِ /api/student-view/upload و رابطِ شاگرد یکسان بماند —
 *  سقفِ ۲۵ مگابایت، deny-list پسوندهای اجرایی/اسکریپت (همان ارسال استاد)،
 *  و پیام‌های فارسیِ یکسان برای دو سو (مستقیم در مرورگر و از سرور).
 */
import { test, expect, describe } from 'bun:test'
import {
  WEB_UPLOAD_MAX_BYTES,
  WEB_UPLOAD_BLOCKED_EXTS,
  webUploadFileError,
} from '../drive-bulk-core'

// ————————— ثابت‌های مرز —————————

describe('دور ۸۲ (گام ۴) — ثابت‌های بارگذاری وب', () => {
  test('سقفِ حجم: ۲۵ مگابایت — هم‌قاموسِ ارسال استاد', () => {
    expect(WEB_UPLOAD_MAX_BYTES).toBe(25 * 1024 * 1024)
  })
  test('deny-list: اجرایی/اسکریپت/صفحه‌وب — همان فهرستِ ارسال استاد', () => {
    for (const ext of ['exe', 'dll', 'bat', 'sh', 'ps1', 'html', 'svg', 'js', 'php', 'py']) {
      expect(WEB_UPLOAD_BLOCKED_EXTS).toContain(ext)
    }
  })
})

// ————————— فایل سالم —————————

describe('دور ۸۲ (گام ۴) — webUploadFileError: فایل معتبر', () => {
  test('PDF/DOCX/MP3 معمولی → null', () => {
    expect(webUploadFileError('Leccion_03.pdf', 1024)).toBeNull()
    expect(webUploadFileError('تمرین شمارهٔ ۳.docx', 5 * 1024 * 1024)).toBeNull()
    expect(webUploadFileError('tarea_de_audio.mp3', 2 * 1024 * 1024)).toBeNull()
  })
  test('بدون پسوند مجاز است (محتوای واقعی در saveFile اسنیف می‌شود)', () => {
    expect(webUploadFileError('بدون-پسوند', 500)).toBeNull()
  })
  test('دقیقاً روی سقف مجاز است — مرزِ بسته', () => {
    expect(webUploadFileError('big.pdf', WEB_UPLOAD_MAX_BYTES)).toBeNull()
  })
})

// ————————— فایل نامعتبر —————————

describe('دور ۸۲ (گام ۴) — webUploadFileError: ردِ نامعتبر', () => {
  test('نام خالی/فقط فاصله → خطای نام', () => {
    expect(webUploadFileError('', 100)).toContain('نام')
    expect(webUploadFileError('   ', 100)).toContain('نام')
  })
  test('حجم صفر → خطای خالی', () => {
    expect(webUploadFileError('a.pdf', 0)).toContain('خالی')
  })
  test('بیش از سقف → خطای ۲۵ مگابایت', () => {
    expect(webUploadFileError('big.pdf', WEB_UPLOAD_MAX_BYTES + 1)).toContain('۲۵')
  })
  test('پسوند ممنوع — بزرگ/کوچک فرقی ندارد', () => {
    expect(webUploadFileError('virus.EXE', 10)).toContain('اجرایی')
    expect(webUploadFileError('page.html', 10)).toContain('اجرایی')
    expect(webUploadFileError('script.js', 10)).toContain('اجرایی')
    expect(webUploadFileError('run.bat', 10)).toContain('اجرایی')
  })
})
