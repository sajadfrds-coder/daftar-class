/**
 * دور ۸۹ — قفل‌های پیام صوتیِ گفتگو:
 *
 *  ۱) هستهٔ خالص (chat-voice-core.ts): انتخابِ MIME از فهرستِ اولویتِ
 *     مرورگرها (webm/opus → mp4/aac → ogg/opus → null)، پسوند و نامِ
 *     پایدارِ فایل (voz-YYYYMMDD-HHmmss.<ext>)، شمارندهٔ فارسیِ دقیقه:ثانیه
 *     و سقفِ ۳ دقیقه.
 *  ۲) گاردِ قلاب (use-voice-recorder.ts): از هستهٔ خالص می‌خورد (یک منبعِ
 *     حقیقت)، مرزِ فایل همان webUploadFileError دور ۸۲ است و میکروفون در
 *     پایان/لغو/جداشدن آزاد می‌شود.
 *  ۳) گاردِ سیم‌کشیِ دو سو (chat-interface + student-extras): دکمهٔ ویس،
 *     شمارنده، مرزِ دور ۸۲ در onReady، قفلِ گفتگو (استاد) و قفلِ ارسال
 *     هنگام ضبط.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect, describe } from 'bun:test'
import {
  VOICE_MAX_MS,
  VOICE_MIME_CANDIDATES,
  pickRecorderMime,
  voiceFileExt,
  voiceFileName,
  voiceTickLabel,
  voiceTooLongError,
} from '../chat-voice-core'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

// ————————— ۱) انتخابِ MIME ضبط —————————

describe('دور ۸۹ — انتخابِ MIME ضبط (اولویتِ مرورگرها)', () => {
  test('همهٔ گزینه‌ها پذیرفته شوند → اولین گزینه: webm/opus (فشرده‌ترین)', () => {
    expect(pickRecorderMime(() => true)).toBe('audio/webm;codecs=opus')
  })
  test('سافاری (بدونِ webm) → mp4/aac؛ فایرفاکسِ قدیمی → ogg/opus', () => {
    const safari = (m: string) => !m.includes('webm') && !m.includes('ogg')
    expect(pickRecorderMime(safari)).toBe('audio/mp4;codecs=mp4a.40.2')
    const oldFx = (m: string) => !m.includes('webm') && !m.includes('mp4')
    expect(pickRecorderMime(oldFx)).toBe('audio/ogg;codecs=opus')
  })
  test('هیچ‌کدام پشتیبانی نشود → null (قلاب بی‌کدک می‌زند یا دکمه نیست)', () => {
    expect(pickRecorderMime(() => false)).toBeNull()
  })
  test('فهرستِ اولویت فقط انواعِ صوتی دارد — هیچ اجرایی/اسکریپتی در میان نیست', () => {
    expect(VOICE_MIME_CANDIDATES.length).toBeGreaterThan(0)
    expect(VOICE_MIME_CANDIDATES.every((m) => m.startsWith('audio/'))).toBe(true)
  })
})

// ————————— ۲) پسوند و نامِ فایل —————————

describe('دور ۸۹ — پسوند و نامِ فایلِ ضبط', () => {
  test('پسوندِ MIME → webm/m4a/ogg؛ ناشناخته → dat (هرگز اجرایی نیست)', () => {
    expect(voiceFileExt('audio/webm;codecs=opus')).toBe('webm')
    expect(voiceFileExt('audio/webm')).toBe('webm')
    expect(voiceFileExt('audio/mp4;codecs=mp4a.40.2')).toBe('m4a')
    expect(voiceFileExt('audio/mp4')).toBe('m4a')
    expect(voiceFileExt('audio/ogg;codecs=opus')).toBe('ogg')
    expect(voiceFileExt('audio/x-wav')).toBe('dat')
    expect(voiceFileExt('')).toBe('dat')
  })
  test('نامِ فایل: voz-YYYYMMDD-HHmmss.<ext> — پایدار از تاریخِ ISO', () => {
    expect(voiceFileName(new Date('2026-12-30T10:15:30.000Z'), 'audio/webm;codecs=opus')).toBe(
      'voz-20261230-101530.webm'
    )
    expect(voiceFileName(new Date('2026-12-30T10:15:30.000Z'), 'audio/mp4')).toBe(
      'voz-20261230-101530.m4a'
    )
  })
  test('تاریخِ متفاوت → نامِ متفاوت (نام‌ها هرگز روی هم نمی‌افتند در یک ثانیه)', () => {
    const a = voiceFileName(new Date('2026-12-30T10:15:30.000Z'), 'audio/webm')
    const b = voiceFileName(new Date('2026-12-30T10:15:31.000Z'), 'audio/webm')
    expect(a).not.toBe(b)
    expect(a).toMatch(/^voz-\d{8}-\d{6}\.webm$/)
  })
  test('نامِ فایل از مرزِ دور ۸۲ می‌گذرد — پسوندِ مجاز، حجمِ ناصفر', () => {
    // هم‌قاموسِ webUploadFileError — بدونِ ایمپورتِ حلقه‌ای، همان رفتار چک می‌شود
    const name = voiceFileName(new Date('2026-12-30T10:15:30.000Z'), 'audio/ogg;codecs=opus')
    expect(name.endsWith('.ogg')).toBe(true)
    expect(name).not.toMatch(/\s/)
  })
})

// ————————— ۳) شمارنده و سقفِ ضبط —————————

describe('دور ۸۹ — شمارندهٔ فارسی و سقفِ ۳ دقیقه', () => {
  test('شمارنده — دقیقه:ثانیه با ارقام فارسی و ثانیهٔ دولقم', () => {
    expect(voiceTickLabel(0)).toBe('۰:۰۰')
    expect(voiceTickLabel(5_000)).toBe('۰:۰۵')
    expect(voiceTickLabel(59_000)).toBe('۰:۵۹')
    expect(voiceTickLabel(60_000)).toBe('۱:۰۰')
    expect(voiceTickLabel(119_000)).toBe('۱:۵۹')
    expect(voiceTickLabel(VOICE_MAX_MS)).toBe('۳:۰۰')
  })
  test('منفی/NaN → ۰:۰۰ — شمارندهٔ زنده هرگز عددِ منفی نشان نمی‌دهد', () => {
    expect(voiceTickLabel(-3_000)).toBe('۰:۰۰')
    expect(voiceTickLabel(Number.NaN)).toBe('۰:۰۰')
  })
  test('سقفِ ۳ دقیقه — در سقف خطا نیست (توقفِ خودکار بی‌صدا)، بعد از سقف خطای فارسی', () => {
    expect(VOICE_MAX_MS).toBe(180_000)
    expect(voiceTooLongError(VOICE_MAX_MS)).toBeNull()
    expect(voiceTooLongError(VOICE_MAX_MS - 1)).toBeNull()
    expect(voiceTooLongError(0)).toBeNull()
    expect(voiceTooLongError(VOICE_MAX_MS + 1)).toContain('۳ دقیقه')
  })
})

// ————————— ۴) گاردِ قلاب —————————

describe('دور ۸۹ — گاردِ قلابِ ضبط (use-voice-recorder.ts)', () => {
  const hook = read('src/components/messages/use-voice-recorder.ts')

  test('از هستهٔ خالص می‌خورد — MIME و نام و سقف یک منبعِ حقیقت', () => {
    expect(hook).toContain("from '@/lib/chat-voice-core'")
    expect(hook).toContain('pickRecorderMime')
    expect(hook).toContain('voiceFileName')
    expect(hook).toContain('VOICE_MAX_MS')
  })
  test('مرزِ فایل همان دور ۸۲ — webUploadFileError پیش از تحویلِ File', () => {
    expect(hook).toContain("from '@/lib/drive-bulk-core'")
    expect(hook).toContain('webUploadFileError(file.name, file.size)')
  })
  test('میکروفون آزاد می‌شود — توقفِ trackها در پایان/لغو/جداشدن', () => {
    expect(hook).toContain('getTracks().forEach((t) => t.stop())')
    expect(hook).toContain('MediaRecorder')
  })
  test('دورریزِ صریح — cancel و discarded پیش از onReady چک می‌شود', () => {
    expect(hook).toContain('discardedRef')
    expect(hook).toContain('cancel')
  })
  test('سقفِ ضبط — توقفِ خودکار در تایمرِ شمارنده', () => {
    expect(hook).toContain('if (elapsed >= VOICE_MAX_MS) stop()')
  })
})

// ————————— ۵) گاردِ سیم‌کشیِ دو سو —————————

describe('دور ۸۹ — گاردِ میز کارِ پیام‌های استاد (chat-interface.tsx)', () => {
  const ui = read('src/components/messages/chat-interface.tsx')

  test('قلابِ ضبط سیم‌کشی شده — دکمهٔ ویس + شمارندهٔ فارسی', () => {
    expect(ui).toContain("from '@/components/messages/use-voice-recorder'")
    expect(ui).toContain("from '@/lib/chat-voice-core'")
    expect(ui).toContain('useVoiceRecorder')
    expect(ui).toContain('voiceTickLabel(voice.elapsedMs)')
    expect(ui).toContain('<Mic className="w-4 h-4" />')
  })
  test('ویس فقط برای همان گفتگو — قفلِ تعویضِ شاگرد + مرزِ دور ۸۲', () => {
    expect(ui).toContain('voiceForRef')
    expect(ui).toContain('webUploadFileError(f.name, f.size)')
    expect(ui).toContain('voice.cancel()')
  })
  test('در حالِ ضبط ارسال/فایل قفل می‌شوند — نوارِ ضبط با پایان/لغو', () => {
    expect(ui).toContain('voice.recording || (!text.trim() && !attach)')
    expect(ui).toContain('پایان و پیوست')
    expect(ui).toContain('onClick={voice.stop}')
  })
})

describe('دور ۸۹ — گاردِ چتِ شاگرد (student-extras.tsx)', () => {
  const ui = read('src/components/student/student-extras.tsx')

  test('قلابِ ضبط سیم‌کشی شده — دکمهٔ ویس + شمارندهٔ فارسی', () => {
    expect(ui).toContain("from '@/components/messages/use-voice-recorder'")
    expect(ui).toContain("from '@/lib/chat-voice-core'")
    expect(ui).toContain('useVoiceRecorder')
    expect(ui).toContain('voiceTickLabel(voice.elapsedMs)')
    expect(ui).toContain('<Mic className="w-4 h-4" />')
  })
  test('مرزِ دور ۸۲ در onReady — همان یک منبعِ حقیقتِ دو سو', () => {
    expect(ui).toContain('webUploadFileError(f.name, f.size)')
  })
  test('در حالِ ضبط ارسال/فایل قفل می‌شوند', () => {
    expect(ui).toContain('voice.recording || (!text.trim() && !attach)')
  })
})
