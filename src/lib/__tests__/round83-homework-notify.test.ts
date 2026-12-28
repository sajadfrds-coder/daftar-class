/**
 * دور ۸۳ — اپگرید فوق‌سنگین: قفل‌های اعلانِ تحویل، وضعیتِ آینهٔ درایو و
 * گزارشِ شبانهٔ استاد.
 *
 * همهٔ قفل‌ها «خالص»‌اند — بدون DB و بدون شبکه؛ همان اصلِ کمکی‌های
 * نمایشیِ دور ۸۱: منطقِ تصمیم در توابعِ خالص زندگی می‌کند و مسیرهای
 * DB/تلگرام دورشان fail-soft پیچیده‌اند.
 */
import { test, expect } from 'bun:test'
import { buildSubmissionNotifyHtml } from '../homework-notify'
import { driveMirrorStatusOf } from '../grading-queue'
import { buildDigestHtml, digestHourOf } from '../teacher-digest'

// ————— ۱) متنِ غنیِ اعلانِ تحویل —————

test('round83: متنِ اعلانِ تحویل — نام، عنوان، نوبت، تیک‌ها، فایل‌ها، صوت، پیام و لینک‌ها', () => {
  const html = buildSubmissionNotifyHtml({
    studentName: 'سارا',
    taskTitle: 'تمرین فعل‌ها',
    source: 'web',
    attemptNo: 2,
    doneCount: 3,
    totalCount: 5,
    fileNames: ['tarea.pdf', 'foto.jpg', 'audio.mp3', 'extra.zip'],
    audioName: 'recording.webm',
    note: 'امتحان داشتم معذرت',
    driveLink: 'https://drive.google.com/file/d/abc/view',
    studentDriveLink: 'https://drive.google.com/file/d/xyz/view',
    submittedAt: new Date('2027-01-15T10:30:00Z'),
  })
  expect(html).toContain('سارا')
  expect(html).toContain('تمرین فعل‌ها')
  expect(html).toContain('نوبتِ تحویل')
  expect(html).toContain('۳ از ۵') // تیک‌ها با رقم فارسی
  expect(html).toContain('tarea.pdf')
  expect(html).toContain('recording.webm')
  expect(html).toContain('امتحان داشتم معذرت')
  expect(html).toContain('https://drive.google.com/file/d/abc/view')
  expect(html).toContain('https://drive.google.com/file/d/xyz/view')
  expect(html).toContain('وبِ شاگرد') // برچسبِ منبع
  // فایل چهارم سقفِ نمایش است — سه اول + سه‌نقطه
  expect(html).toContain('…')
})

test('round83: برچسبِ منبع برای هر سه مسیرِ تحویل درست است', () => {
  const of = (source: Parameters<typeof buildSubmissionNotifyHtml>[0]['source']) =>
    buildSubmissionNotifyHtml({ studentName: 'الف', taskTitle: 'ب', source })
  expect(of('web')).toContain('وبِ شاگرد')
  expect(of('bot-files')).toContain('ربات — ارسالِ فایل‌ها')
  expect(of('bot-media')).toContain('ربات — رسانه')
  expect(of('bot-text')).toContain('ربات — پاسخِ متنی')
})

test('round83: قفلِ امنیت — HTML تزریقی در نام/عنوان/پیام می‌شکند به متنِ امن', () => {
  const html = buildSubmissionNotifyHtml({
    studentName: '<script>alert(1)</script>',
    taskTitle: '<b>bold</b>',
    source: 'bot-text',
    note: '<img src=x onerror=alert(2)>',
  })
  expect(html).not.toContain('<script>')
  expect(html).not.toContain('<img')
  expect(html).toContain('&lt;script&gt;')
  expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;')
})

test('round83: تحویلِ نوبتِ اول نشانِ «نوبت» ندارد و تحویلِ بی‌محتوا نمی‌ترکد', () => {
  const minimal = buildSubmissionNotifyHtml({ studentName: 'الف', taskTitle: 'ب', source: 'bot-media' })
  expect(minimal).not.toContain('نوبتِ تحویل')
  expect(minimal).toContain('الف')
  const empty = buildSubmissionNotifyHtml({
    studentName: 'الف',
    taskTitle: 'ب',
    source: 'web',
    fileNames: [],
    note: '   ',
    attemptNo: null,
  })
  expect(empty).not.toContain('پیامِ شاگرد') // نوتِ خالی حذف می‌شود
  expect(empty).not.toContain('نوبتِ تحویل')
  expect(empty).toContain('الف')
})

// ————— ۲) وضعیت آینهٔ درایو —————

test('round83: وضعیت آینه — مرده بر معلق، معلق بر رسیده، رسیده نیازمند لینکِ استاد', () => {
  expect(driveMirrorStatusOf(1, 2, true)).toBe('dead')
  expect(driveMirrorStatusOf(1, 0, false)).toBe('dead')
  expect(driveMirrorStatusOf(0, 2, false)).toBe('pending')
  expect(driveMirrorStatusOf(0, 0, true)).toBe('ok')
  expect(driveMirrorStatusOf(0, 0, false)).toBe('none')
})

// ————— ۳) گزارشِ شبانهٔ استاد —————

test('round83: گزارشِ شبانه — شمارنده‌ها، هشدارِ مرده‌ها و خطِ تمیزیِ شبِ خلوت', () => {
  const busy = buildDigestHtml(
    {
      submissionsToday: 4,
      pendingGrading: 2,
      staleGrading: 1,
      returnedPending: 3,
      drivePending: 1,
      driveDead: 2,
    },
    new Date('2027-02-01T17:30:00Z')
  )
  expect(busy).toContain('گزارشِ شبانهٔ دفتر کلاس')
  expect(busy).toContain('۴') // تحویل‌های امروز با رقم فارسی
  expect(busy).toContain('کهنه')
  expect(busy).toContain('در انتظارِ اصلاحِ شاگرد')
  expect(busy).toContain('مرده')
  expect(busy).toContain('تلاش مجدد')

  const clean = buildDigestHtml({
    submissionsToday: 0,
    pendingGrading: 0,
    staleGrading: 0,
    returnedPending: 0,
    drivePending: 0,
    driveDead: 0,
  })
  expect(clean).toContain('چیزی معطلِ تو نیست')
  expect(clean).not.toContain('تلاش مجدد') // وقتی مرده‌ای نیست، هشدار هم نیست
})

test('round83: ساعتِ گزارش — پیش‌فرض ۲۱؛ خارجِ بازه یا خراب → پیش‌فرض؛ ۰ و ۲۳ معتبر', () => {
  expect(digestHourOf(undefined)).toBe(21)
  expect(digestHourOf(null)).toBe(21)
  expect(digestHourOf(21)).toBe(21)
  expect(digestHourOf(0)).toBe(0)
  expect(digestHourOf(23)).toBe(23)
  expect(digestHourOf(24)).toBe(21)
  expect(digestHourOf(-1)).toBe(21)
  expect(digestHourOf('9')).toBe(9)
  expect(digestHourOf('abc')).toBe(21)
})
