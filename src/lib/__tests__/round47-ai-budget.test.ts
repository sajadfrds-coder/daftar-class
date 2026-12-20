/**
 * دور ۴۷ — قفلِ رگرسیونِ کلاسِ «سوءاستفادهٔ هزینه‌ای AI» و «قفل لاگین»:
 *
 *  - هر فراخوان مدل (aiComplete/aiVision) باید بودجهٔ سراسری و پنجرهٔ لغزان
 *    per-user را چک کند — حذفشان یعنی صورتحساب مدل قابل انفجار است
 *  - سهمیهٔ روزانهٔ diario باید قبل از ساخت ردیف و فراخوانِ AI enforced باشد
 *  - AIِ شاگرد فقط diario است: chat شاگرد ۴۰۳ و tts با توکن شاگرد ۴۰۳
 *  - لاگین: سقف per-IP و per-account پیش از verifyPassword چک می‌شود (۴۲۹)
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { test, expect } from 'bun:test'

const root = join(import.meta.dir, '..', '..', '..')
const read = (rel: string) => readFileSync(join(root, rel), 'utf8')

test('round47: aiComplete و aiVision بودجه + ریت‌لیمیت per-user چک می‌کنند', () => {
  const src = read('src/lib/ai/providers.ts')
  const complete = src.slice(src.indexOf('export async function aiComplete'), src.indexOf('export async function aiVision'))
  expect(complete).toContain('await checkBudget()')
  expect(complete).toContain('checkUserRate(opts.userId)')
  const vision = src.slice(src.indexOf('export async function aiVision'), src.indexOf('export async function aiTTS'))
  expect(vision).toContain('await checkBudget()')
  expect(vision).toContain('checkUserRate(opts.studentId || opts.teacherId)')
})

test('round47: سهمیهٔ روزانهٔ diario قبل از فراخوانِ AI enforced است', () => {
  const src = read('src/lib/diario.ts')
  // count → reject → create باید به همین ترتیب باشد؛ create بعد از چکِ سهمیه
  const submit = src.slice(src.indexOf('export async function submitDailyText'), src.indexOf('dailyText.create'))
  expect(submit).toContain('todayCount >= limits.dailyCount')
})

test('round47: chat شاگرد ۴۰۳ و tts با توکن شاگرد رد می‌شود', () => {
  const src = read('src/app/api/ai/route.ts')
  expect(src).toMatch(/action === 'chat'/)
  expect(src).toMatch(/گفتگوی آزاد با هوش مصنوعی برداشته شد/)
  expect(src).toMatch(/if \(body\.s\) throw new HttpError\(403/)
})

test('round47: لاگین سقف per-IP و per-account را پیش از verifyPassword چک می‌کند', () => {
  const src = read('src/app/api/auth/route.ts')
  const login = src.slice(src.indexOf('export async function POST'), src.indexOf('verifyPassword(password, teacher.passwordHash)'))
  expect(login).toContain('loginBlocked(ip)')
  expect(login).toContain('accountBlocked(loginName)')
})
