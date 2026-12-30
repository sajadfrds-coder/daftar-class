/**
 * دور ۸۸ — قفل‌های ترمیمِ ارجاعِ آویختهٔ صدای ربات (نکتهٔ جاماندهٔ سندِ دور ۸۷):
 *
 *  ۱) هستهٔ خالصِ مرگ‌شناسی (collectDoomedSubmissionKeys): صدای قبلی فقط با
 *     صدای تازه محکوم می‌شود؛ ارجاع‌های SubmissionHistory و فایل‌های تازه
 *     محافظت می‌شوند؛ تکرار/خالی حذف؛ بازخوردِ صوتیِ استاد اصلاً وارد نمی‌شود.
 *  ۲) گاردِ ربات (submission-multi.ts): رکوردِ قبلی «پیش از» upsert خوانده
 *     می‌شود (ستونِ تازه‌شدهٔ filePath دیگر ارجاعِ قدیمی را نمی‌پوشاند)،
 *     جریانِ تلگرامی هرگز صدای تازه نمی‌آورد (hasNewAudio=false) و ارجاع‌های
 *     SubmissionHistory محافظت می‌شوند — الگویِ خامِ «audioPath همیشه محکوم»
 *     حذف شده.
 *  ۳) گاردِ مسیرِ وب (submit/route.ts): همان هستهٔ خالص با hasNewAudio از
 *     mirrorAudio — یک منبعِ حقیقت برای دو کانال (الگوی buildSubmissionFileName).
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect, describe } from 'bun:test'
import { collectDoomedSubmissionKeys } from '../web-submit-core'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string): string => readFileSync(join(root, rel), 'utf8')

// ————————— ۱) هستهٔ خالص: صدا فقط با صدای تازه —————————

describe('دور ۸۸ — صدای قبلی فقط با صدای تازه محکوم می‌شود', () => {
  test('ربات (بدونِ صدای تازه): audioPath زنده می‌ماند — باگِ اصلیِ دور ۸۸', () => {
    const doomed = collectDoomedSubmissionKeys({
      oldFileKeys: ['old-1.pdf', 'old-2.pdf'],
      oldSingleFileKey: 'old-1.pdf',
      oldAudioKey: 'aud-old.mp3',
      hasNewAudio: false,
      keepKeys: ['new-1.pdf'],
    })
    expect(doomed).toContain('old-1.pdf')
    expect(doomed).toContain('old-2.pdf')
    expect(doomed).not.toContain('aud-old.mp3')
    expect(doomed).not.toContain('new-1.pdf')
  })
  test('وب (با صدای تازه): صدای قبلی جایگزین و محکوم می‌شود', () => {
    const doomed = collectDoomedSubmissionKeys({
      oldFileKeys: [],
      oldSingleFileKey: null,
      oldAudioKey: 'aud-old.mp3',
      hasNewAudio: true,
      keepKeys: ['new-aud.mp3'],
    })
    expect(doomed).toEqual(['aud-old.mp3'])
  })
  test('وب بدونِ صدای تازه: صدای قبلی نگه داشته می‌شود (تحویلِ فقط-فایل)', () => {
    const doomed = collectDoomedSubmissionKeys({
      oldFileKeys: ['old-1.pdf'],
      oldSingleFileKey: 'old-1.pdf',
      oldAudioKey: 'aud-old.mp3',
      hasNewAudio: false,
      keepKeys: ['new-1.pdf'],
    })
    expect(doomed).toEqual(['old-1.pdf'])
  })
  test('hasNewAudio بدونِ صدای قبلی: چیزی برای محکوم‌کردن نیست', () => {
    const doomed = collectDoomedSubmissionKeys({
      oldFileKeys: ['old-1.pdf'],
      oldSingleFileKey: null,
      oldAudioKey: null,
      hasNewAudio: true,
      keepKeys: [],
    })
    expect(doomed).toEqual(['old-1.pdf'])
  })
})

// ————————— ۲) هستهٔ خالص: محافظت‌شده‌ها و بهداشتِ فهرست —————————

describe('دور ۸۸ — ارجاع‌های تاریخچه و فایل‌های تازه محافظت می‌شوند', () => {
  test('کلیدِ ارجاع‌شده در SubmissionHistory زنده می‌ماند (سناریوی وب→متنی→ربات)', () => {
    // شاگرد از وب با فایل‌های A تحویل داده؛ بعد تحویلِ فقط-متنیِ وب تاریخچه را
    // برای A-1 ساخته؛ حالا ربات با فایل‌های C جایگزین می‌کند — A-1 مالِ تاریخچه است
    const doomed = collectDoomedSubmissionKeys({
      oldFileKeys: ['A-1.pdf', 'A-2.pdf'],
      oldSingleFileKey: 'A-1.pdf',
      oldAudioKey: 'aud.mp3',
      hasNewAudio: false,
      keepKeys: ['C-1.pdf', 'A-1.pdf'],
    })
    expect(doomed).toEqual(['A-2.pdf'])
  })
  test('فایل‌های تازهٔ همین ارسال هرگز محکوم نمی‌شوند (حتی بازنویسیِ همان کلید)', () => {
    const doomed = collectDoomedSubmissionKeys({
      oldFileKeys: ['same-key.pdf'],
      oldSingleFileKey: 'same-key.pdf',
      oldAudioKey: null,
      hasNewAudio: false,
      keepKeys: ['same-key.pdf'], // محتوای یکسان → همان کلید ذخیره (CAS)
    })
    expect(doomed).toEqual([])
  })
  test('تکرارها یک‌بار؛ کلیدهای خالی/null/undefined حذف', () => {
    const doomed = collectDoomedSubmissionKeys({
      oldFileKeys: ['x.pdf', 'x.pdf', null, undefined, ''],
      oldSingleFileKey: 'x.pdf',
      oldAudioKey: 'y.mp3',
      hasNewAudio: true,
      keepKeys: [],
    })
    expect(doomed).toEqual(['x.pdf', 'y.mp3'])
  })
  test('همه خالی → فهرستِ خالی؛ اولین ارسال (بدونِ سابقه) چیزی محکوم نیست', () => {
    expect(collectDoomedSubmissionKeys({
      oldFileKeys: [], oldSingleFileKey: null, oldAudioKey: null, hasNewAudio: true, keepKeys: [],
    })).toEqual([])
    expect(collectDoomedSubmissionKeys({
      oldFileKeys: [], oldSingleFileKey: null, oldAudioKey: null, hasNewAudio: false, keepKeys: ['new-1.pdf'],
    })).toEqual([])
  })
  test('ستونِ تک‌فایلیِ قدیمی (تحویلِ legacy بدونِ ردیف) محکوم می‌شود', () => {
    const doomed = collectDoomedSubmissionKeys({
      oldFileKeys: [], // تحویلِ قبل از دور ۳۵ — ردیفِ SubmissionFile ندارد
      oldSingleFileKey: 'legacy-1.pdf',
      oldAudioKey: null,
      hasNewAudio: false,
      keepKeys: ['new-1.pdf'],
    })
    expect(doomed).toEqual(['legacy-1.pdf'])
  })
})

// ————————— ۳) گاردِ ربات —————————

describe('دور ۸۸ — گاردِ ربات (submission-multi.ts)', () => {
  const bot = read('src/lib/submission-multi.ts')

  test('رکوردِ قبلی پیش از upsert خوانده می‌شود — ستونِ تازه‌شده ارجاعِ قدیمی را نمی‌پوشاند', () => {
    expect(bot).toContain('const prevSub = await db.submission')
    // خواندنِ قدیمی «بعد از upsert» حذف شده (filePath تازه‌شده برمی‌گشت)
    expect(bot).not.toContain('const oldSub = await db.submission.findUnique')
  })
  test('جریانِ تلگرامی هرگز صدای تازه نمی‌آورد — audioPath زنده می‌ماند', () => {
    expect(bot).toContain('hasNewAudio: false')
    // الگویِ خامِ باگ: audioPath بی‌قیدوشرط در فهرستِ محکوم‌ها
    expect(bot).not.toContain('[oldSub.filePath, oldSub.audioPath]')
  })
  test('از هستهٔ خالص استفاده می‌کند — یک منبعِ حقیقت با مسیرِ وب', () => {
    expect(bot).toContain('collectDoomedSubmissionKeys')
    expect(bot).toContain("from '@/lib/web-submit-core'")
  })
  test('ارجاع‌های SubmissionHistory خوانده و محافظت می‌شوند', () => {
    expect(bot).toContain('db.submissionHistory')
    expect(bot).toContain('histRefs')
  })
})

// ————————— ۴) گاردِ مسیرِ وب —————————

describe('دور ۸۸ — گاردِ مسیرِ وب (submit/route.ts)', () => {
  const route = read('src/app/api/student-view/submit/route.ts')

  test('همان هستهٔ خالص — مرگ‌شناسیِ درون‌خطی حذف شده', () => {
    expect(route).toContain('collectDoomedSubmissionKeys(')
    expect(route).not.toContain('const keep = new Set')
  })
  test('hasNewAudio از mirrorAudio — صدای قبلی فقط با صدای تازه', () => {
    expect(route).toContain('hasNewAudio: Boolean(mirrorAudio)')
  })
  test('نگهبانِ دور ۸۷ سرِ جای خودش — فقط وقتی فایلِ تازه آمده مرگ‌شناسی می‌شود', () => {
    expect(route).toContain('if (prev && savedFiles.length > 0)')
  })
})
