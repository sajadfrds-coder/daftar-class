/**
 * تست ماژول ارسال چندفایلی تکلیف
 * اجرا: bun scripts/test-submission-multi.ts
 */

import { buildFileName } from '../src/lib/submission-multi'
import { getJalaliParts } from '../src/lib/jalali'
import { JALALI_MONTHS } from '../src/lib/drive'

let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) {
    console.log(`  ✅ ${name}`)
    passed++
  } else {
    console.error(`  ❌ ${name}`)
    failed++
  }
}

function testFileNameGeneration(): void {
  console.log('\n📋 تست نام‌گذاری فایل')

  // نام پایه تعیین‌شده + شماره خودکار + پسوند اصلی
  assert(
    buildFileName('Leccion_03_Ejercicio_01', 'Tarea 3', 1, 'document.pdf') === 'Leccion_03_Ejercicio_01_01.pdf',
    'نام پایه + شماره ۰۱ + pdf'
  )
  assert(
    buildFileName('Leccion_03_Ejercicio_01', 'Tarea 3', 2, 'photo.jpg') === 'Leccion_03_Ejercicio_01_02.jpg',
    'نام پایه + شماره ۰۲ + jpg'
  )
  assert(
    buildFileName('Leccion_03_Ejercicio_01', 'Tarea 3', 3, 'audio.mp3') === 'Leccion_03_Ejercicio_01_03.mp3',
    'نام پایه + شماره ۰۳ + mp3'
  )

  // بدون نام پایه — از عنوان تکلیف استفاده می‌شود
  const fromTitle = buildFileName(null, 'Tarea de Español', 1, 'file.pdf')
  assert(fromTitle.startsWith('Tarea_de_Espanol_'), 'بدون baseFileName از عنوان تکلیف استفاده می‌شود')
  assert(fromTitle.endsWith('_01.pdf'), 'شماره ۰۱ اضافه می‌شود')

  // شماره ۲ رقمی
  assert(
    buildFileName('Base', 'Title', 10, 'f.bin').endsWith('_10.bin'),
    'شماره ۱۰ دو رقمی'
  )

  // پسوند نامعتبر → bin
  const noExt = buildFileName('Base', 'Title', 1, 'noextension')
  assert(noExt.endsWith('.bin'), 'بدون پسوند → bin')
}

function testJalaliMonths(): void {
  console.log('\n📋 تست ماه‌های شمسی')

  assert(JALALI_MONTHS.length === 12, '۱۲ ماه')
  assert(JALALI_MONTHS[0] === 'فروردین', 'ماه ۱ = فروردین')
  assert(JALALI_MONTHS[5] === 'شهریور', 'ماه ۶ = شهریور')
  assert(JALALI_MONTHS[11] === 'اسفند', 'ماه ۱۲ = اسفند')
  assert(JALALI_MONTHS[8] === 'آذر', 'ماه ۹ = آذر')
}

function testJalaliDateParts(): void {
  console.log('\n📋 تست getJalaliParts')
  const parts = getJalaliParts(new Date())
  assert(parts.jm >= 1 && parts.jm <= 12, `ماه شمسی معتبر: ${parts.jm}`)
  assert(parts.jd >= 1 && parts.jd <= 31, `روز شمسی معتبر: ${parts.jd}`)
  assert(parts.jy > 1400, `سال شمسی > ۱۴۰۰: ${parts.jy}`)
}

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════')
  console.log('  تست ماژول ارسال چندفایلی')
  console.log('═══════════════════════════════════════')

  try {
    testFileNameGeneration()
    testJalaliMonths()
    testJalaliDateParts()
  } catch (e) {
    console.error('\n💥 خطای غیرمنتظره:', e)
    failed++
  }

  console.log('\n═══════════════════════════════════════')
  console.log(`  نتیجه: ${passed} passed, ${failed} failed`)
  console.log('═══════════════════════════════════════\n')

  if (failed > 0) process.exit(1)
}

main().catch((e) => {
  console.error('Fatal:', e)
  process.exit(1)
})
