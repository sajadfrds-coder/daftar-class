/**
 * تست ماژول یادآور هوشمند
 * اجرا: bun scripts/test-smart-reminders.ts
 */
let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) { console.log(`  ✅ ${name}`); passed++ }
  else { console.error(`  ❌ ${name}`); failed++ }
}

async function testSettingsDefaults(): Promise<void> {
  console.log('\n📋 تست تنظیمات پیش‌فرض')
  const { getReminderSettings } = await import('../src/lib/smart-reminders')
  const settings = await getReminderSettings()

  assert(Array.isArray(settings.preSessionHours) && settings.preSessionHours.includes(24), 'preSessionHours شامل ۲۴')
  assert(Array.isArray(settings.preSessionHours) && settings.preSessionHours.includes(1), 'preSessionHours شامل ۱')
  assert(settings.sendEmail === true, 'sendEmail = true')
  assert(settings.sendTelegram === true, 'sendTelegram = true')
  assert(settings.requestConfirmation === true, 'requestConfirmation = true')
  assert(settings.postSessionDelayMin === 90, 'postSessionDelayMin = 90')
  assert(settings.morningBriefEnabled === true, 'morningBriefEnabled = true')
  assert(settings.morningBriefHour === 8, 'morningBriefHour = 8')
  assert(settings.askCancelReason === true, 'askCancelReason = true')
  assert(settings.askReschedule === true, 'askReschedule = true')
  assert(Array.isArray(settings.taskReminderHours) && settings.taskReminderHours.includes(24), 'taskReminderHours شامل ۲۴')
  assert(Array.isArray(settings.taskReminderHours) && settings.taskReminderHours.includes(6), 'taskReminderHours شامل ۶')
}

async function testSettingsUpdate(): Promise<void> {
  console.log('\n📋 تست به‌روزرسانی تنظیمات')
  const { setReminderSettings, getReminderSettings } = await import('../src/lib/smart-reminders')

  // به‌روزرسانی
  const updated = await setReminderSettings({ sendEmail: false, morningBriefHour: 9 })
  assert(updated.sendEmail === false, 'sendEmail = false پس از به‌روزرسانی')
  assert(updated.morningBriefHour === 9, 'morningBriefHour = 9 پس از به‌روزرسانی')

  // برگرداندن به پیش‌فرض
  await setReminderSettings({ sendEmail: true, morningBriefHour: 8 })
  const restored = await getReminderSettings()
  assert(restored.sendEmail === true, 'sendEmail برگشت به true')
  assert(restored.morningBriefHour === 8, 'morningBriefHour برگشت به ۸')
}

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════')
  console.log('  تست یادآور هوشمند')
  console.log('═══════════════════════════════════════')
  try {
    await testSettingsDefaults()
    await testSettingsUpdate()
  } catch (e) {
    console.error('\n💥 خطا:', e)
    failed++
  }
  console.log('\n═══════════════════════════════════════')
  console.log(`  نتیجه: ${passed} passed, ${failed} failed`)
  console.log('═══════════════════════════════════════\n')
  if (failed > 0) process.exit(1)
}

main().catch((e) => { console.error('Fatal:', e); process.exit(1) })
