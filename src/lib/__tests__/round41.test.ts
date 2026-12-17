/**
 * تست‌های واحد — دور ۴۱ (تکمیل چرخهٔ نظرسنجی + یکپارچگی اعلان‌ها).
 *
 * یافتهٔ اصلی: پاسخِ شاگرد به نظرسنجی (rating/comment/answeredAt) «تعداد» را
 * عوض نمی‌کند — ردیف از قبل با ثبت‌نام ساخته شده. چون CourseSurvey در
 * FP_TABLES (چک‌سامِ وضعیتِ تغییرپذیر) نبود، اثر انگشتِ سینک تغییر نمی‌کرد
 * و بیکن ۵ثانیه‌ای هرگز پاسخ را به نمونهٔ پنل نمی‌فرستاد (ادامهٔ حفرهٔ
 * دور ۴۰ — سینکِ نظرسنجی بدون پوششِ وضعیتِ تغییرپذیر ناقص بود).
 * اصلاح جانبی: kickSync در saveCourseSurveyRating/Comment برای push فوری.
 *
 * اجرا: bun test (bun:test داخلی است).
 */
import { describe, expect, test, beforeAll } from 'bun:test'
import { db, schemaReady } from '../db'
import { dataFingerprint } from '../sync'
import { saveCourseSurveyRating, saveCourseSurveyComment } from '../course-survey'

// دور ۴۰ — هیچ کوئری DB قبل از اتمام مهاجرتِ خودکار
beforeAll(async () => {
  await schemaReady
})

const SID = 'test-round41-student'

describe('دور ۴۱ — پاسخ نظرسنجی در اثر انگشت سینک دیده می‌شود', () => {
  test('ثبت امتیاز/نظر، fp را عوض می‌کند (بیکن push می‌زند)', async () => {
    await db.student.upsert({
      where: { id: SID },
      update: {},
      create: { id: SID, name: 'شاگرد دور ۴۱', token: 'test-round41-token' },
    })
    await db.courseSurvey.deleteMany({ where: { studentId: SID } })
    const survey = await db.courseSurvey.create({
      data: { studentId: SID, context: 'package', refId: 'pkg-round41', refTitle: 'بستهٔ تست دور ۴۱' },
    })

    // نظرسنجیِ درانتظار: fp خط پایه
    const fp1 = await dataFingerprint()

    // شاگرد امتیاز می‌دهد — تعداد عوض نمی‌شود؛ فقط وضعیتِ ردیف
    await saveCourseSurveyRating(survey.id, 4)
    const fp2 = await dataFingerprint()
    // بدون FP_TABLES دور ۴۱: fp2 === fp1 و پاسخ هرگز سینک نمی‌شد
    expect(fp2).not.toBe(fp1)

    // نظر متنی هم fp را جابه‌جا می‌کند
    const fp3 = await dataFingerprint()
    await saveCourseSurveyComment(survey.id, 'ممنون، دوره عالی بود')
    const fp4 = await dataFingerprint()
    expect(fp4).not.toBe(fp3)
  })

  test('پاسخ ثبت‌شده با ارزش واقعی (rating + answeredAt) در payload سینک می‌رود', async () => {
    const { buildSyncPayload } = await import('../sync')
    const survey = await db.courseSurvey.findFirst({
      where: { studentId: SID },
      select: { id: true, rating: true, answeredAt: true, comment: true },
    })
    expect(survey).not.toBeNull()
    expect(survey!.rating).toBe(4)
    expect(survey!.answeredAt).not.toBeNull()

    const payload = await buildSyncPayload('test-round41-fp')
    const mine = (payload.surveys ?? []).find((s) => (s as { id?: string }).id === survey!.id) as
      | { rating?: number; answeredAt?: string; comment?: string }
      | undefined
    expect(mine).toBeTruthy()
    expect(mine!.rating).toBe(4)
    expect(mine!.answeredAt).not.toBeNull()
    expect(mine!.comment).toBe('ممنون، دوره عالی بود')
  })
})

describe('دور ۴۱ — پاک‌سازی', () => {
  test('ردیف‌های آزمایشی حذف می‌شوند', async () => {
    await db.courseSurvey.deleteMany({ where: { studentId: SID } })
    await db.student.deleteMany({ where: { id: SID } })
    expect(true).toBe(true)
  })
})
