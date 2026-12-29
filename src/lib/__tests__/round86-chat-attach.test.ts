/**
 * دور ۸۶ — قفل‌های پیوستِ گفتگو (پیام‌رسانِ پیوست‌دار):
 *
 *  نگاشتِ MIME → جنسِ حباب، تصمیمِ رندر (mime مقدم بر kind)، برچسبِ فارسی،
 *  لینکِ سرو (استاد/شاگرد/دانلود) و ارجاعِ مرزِ مشترکِ فایل با دور ۸۲ —
 *  همه خالص، بدون I/O؛ همان الگوی round82-web-upload.test.ts.
 */
import { test, expect, describe } from 'bun:test'
import {
  chatKindForMime,
  isImageAttach,
  isAudioAttach,
  isVideoAttach,
  attachLabel,
  chatAttachmentUrl,
} from '../chat-attachment-core'
import { webUploadFileError, WEB_UPLOAD_MAX_BYTES } from '../drive-bulk-core'

// ————————— نگاشتِ MIME → جنسِ حباب —————————

describe('دور ۸۶ — chatKindForMime: جنسِ حباب', () => {
  test('عکس‌ها → photo', () => {
    expect(chatKindForMime('image/jpeg')).toBe('photo')
    expect(chatKindForMime('image/png')).toBe('photo')
    expect(chatKindForMime('image/webp')).toBe('photo')
    expect(chatKindForMime('image/heic')).toBe('photo')
  })
  test('صوت‌های معمولی → audio (آهنگ/فایل صوتی)', () => {
    expect(chatKindForMime('audio/mpeg')).toBe('audio')
    expect(chatKindForMime('audio/mp4')).toBe('audio')
    expect(chatKindForMime('audio/wav')).toBe('audio')
  })
  test('ویس‌ها → voice (کدک‌های ضبطِ مرورگر و تلگرام)', () => {
    expect(chatKindForMime('audio/ogg')).toBe('voice')
    expect(chatKindForMime('audio/webm')).toBe('voice')
    expect(chatKindForMime('audio/webm;codecs=opus')).toBe('voice')
    expect(chatKindForMime('audio/opus')).toBe('voice')
  })
  test('ویدیو → video', () => {
    expect(chatKindForMime('video/mp4')).toBe('video')
    expect(chatKindForMime('video/webm')).toBe('video')
  })
  test('PDF/متنی/خالی/ناشناخته → document (کارتِ فایل)', () => {
    expect(chatKindForMime('application/pdf')).toBe('document')
    expect(chatKindForMime('text/plain')).toBe('document')
    expect(chatKindForMime('application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('document')
    expect(chatKindForMime('')).toBe('document')
    expect(chatKindForMime('application/octet-stream')).toBe('document')
  })
  test('بزرگ/کوچک بودنِ حروف مهم نیست', () => {
    expect(chatKindForMime('IMAGE/PNG')).toBe('photo')
    expect(chatKindForMime('Audio/OGG')).toBe('voice')
    expect(chatKindForMime('VIDEO/MP4')).toBe('video')
  })
})

// ————————— تصمیمِ رندر —————————

describe('دور ۸۶ — تصمیمِ رندر: mime مقدم بر kind', () => {
  test('isImageAttach: با kind و با mime', () => {
    expect(isImageAttach('photo', null)).toBe(true)
    expect(isImageAttach(null, 'image/heic')).toBe(true)
    expect(isImageAttach('document', 'image/png')).toBe(true)
    expect(isImageAttach('document', 'application/pdf')).toBe(false)
    expect(isImageAttach('text', null)).toBe(false)
  })
  test('ردیف‌های قدیمیِ دور ۸۲ (kind=document با mime عکس/صدا) درست رندر می‌شوند', () => {
    expect(isImageAttach('document', 'image/jpeg')).toBe(true)
    expect(isAudioAttach('document', 'audio/mpeg')).toBe(true)
    expect(isVideoAttach('document', 'video/mp4')).toBe(true)
  })
  test('isAudioAttach: voice و audio و mime صوتی', () => {
    expect(isAudioAttach('voice', null)).toBe(true)
    expect(isAudioAttach('audio', null)).toBe(true)
    expect(isAudioAttach(null, 'audio/ogg')).toBe(true)
    expect(isAudioAttach('photo', 'image/png')).toBe(false)
    expect(isAudioAttach('text', null)).toBe(false)
  })
  test('isVideoAttach: kind و mime ویدیویی', () => {
    expect(isVideoAttach('video', null)).toBe(true)
    expect(isVideoAttach(null, 'video/webm')).toBe(true)
    expect(isVideoAttach('audio', 'audio/mpeg')).toBe(false)
    expect(isVideoAttach(null, null)).toBe(false)
  })
  test('پیام متنی ساده (kind=text بدون فایل) هیچ‌کدام نیست', () => {
    expect(isImageAttach('text', null)).toBe(false)
    expect(isAudioAttach('text', null)).toBe(false)
    expect(isVideoAttach('text', null)).toBe(false)
  })
})

// ————————— برچسبِ فارسی —————————

describe('دور ۸۶ — attachLabel: برچسبِ کارت', () => {
  test('نگاشتِ کاملِ پنج جنس', () => {
    expect(attachLabel('photo')).toBe('📷 عکس')
    expect(attachLabel('voice')).toBe('🎙 ویس')
    expect(attachLabel('audio')).toBe('🎵 صدا')
    expect(attachLabel('video')).toBe('🎬 ویدیو')
    expect(attachLabel('document')).toBe('📎 فایل')
  })
  test('ناشناخته/خالی → کارتِ فایل', () => {
    expect(attachLabel('sticker')).toBe('📎 فایل')
    expect(attachLabel(null)).toBe('📎 فایل')
    expect(attachLabel(undefined)).toBe('📎 فایل')
  })
})

// ————————— لینکِ سرو —————————

describe('دور ۸۶ — chatAttachmentUrl: لینکِ سروِ پیوست', () => {
  test('استاد (بدون توکن)', () => {
    expect(chatAttachmentUrl('ck86abc')).toBe('/api/messages/file?id=ck86abc')
  })
  test('شاگرد (?s=token) — ترتیبِ پارامترها پایدار', () => {
    expect(chatAttachmentUrl('ck86abc', { token: 'tok123' })).toBe(
      '/api/messages/file?id=ck86abc&s=tok123'
    )
  })
  test('دانلود (download=1) + ترکیب با توکن', () => {
    expect(chatAttachmentUrl('ck86abc', { download: true })).toBe(
      '/api/messages/file?id=ck86abc&download=1'
    )
    expect(chatAttachmentUrl('ck86abc', { token: 'tok123', download: true })).toBe(
      '/api/messages/file?id=ck86abc&s=tok123&download=1'
    )
  })
})

// ————————— مرزِ مشترکِ فایل با دور ۸۲ —————————

describe('دور ۸۶ — مرزِ مشترک: همان webUploadFileError دور ۸۲', () => {
  test('سقفِ ۲۵ مگابایت روی پیوستِ چت هم همان است', () => {
    expect(webUploadFileError('big.pdf', WEB_UPLOAD_MAX_BYTES)).toBeNull()
    expect(webUploadFileError('big.pdf', WEB_UPLOAD_MAX_BYTES + 1)).toContain('۲۵')
  })
  test('deny-list اجرایی/اسکریپت — پیوستِ چت هم فیلتر می‌شود', () => {
    expect(webUploadFileError('virus.exe', 10)).toContain('اجرایی')
    expect(webUploadFileError('page.html', 10)).toContain('اجرایی')
  })
})
