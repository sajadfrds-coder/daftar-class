/**
 * تست ماژول یادآور پیشرفته
 * اجرا: bun scripts/test-advanced-reminders.ts
 */
let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) { console.log(`  ✅ ${name}`); passed++ }
  else { console.error(`  ❌ ${name}`); failed++ }
}

async function testSettingsDefaults(): Promise<void> {
  console.log('\n📋 تست تنظیمات پیش‌فرض پیشرفته')
  const { getAdvancedSettings } = await import('../src/lib/advanced-reminders')
  const s = await getAdvancedSettings()

  assert(s.escalationEnabled === true, 'escalationEnabled = true')
  assert(s.noShowDetectionMin === 10, 'noShowDetectionMin = 10')
  assert(s.autoMakeupEnabled === true, 'autoMakeupEnabled = true')
  assert(s.autoMakeupDaysAhead === 3, 'autoMakeupDaysAhead = 3')
  assert(s.streakProtectionEnabled === true, 'streakProtectionEnabled = true')
  assert(s.streakWarningThreshold === 3, 'streakWarningThreshold = 3')
  assert(s.dndStartHour === 22, 'dndStartHour = 22')
  assert(s.dndEndHour === 8, 'dndEndHour = 8')
  assert(s.parentNotifyAfterAbsences === 2, 'parentNotifyAfterAbsences = 2')
  assert(s.postClassFollowUpEnabled === true, 'postClassFollowUpEnabled = true')
  assert(s.postClassFollowUpDelayMin === 120, 'postClassFollowUpDelayMin = 120')
  assert(s.preClassChecklistEnabled === true, 'preClassChecklistEnabled = true')
  assert(s.preClassChecklistMin === 15, 'preClassChecklistMin = 15')
  assert(s.reEngagementEnabled === true, 'reEngagementEnabled = true')
  assert(s.reEngagementDays === 7, 'reEngagementDays = 7')
}

async function testSettingsUpdate(): Promise<void> {
  console.log('\n📋 تست به‌روزرسانی تنظیمات')
  const { setAdvancedSettings, getAdvancedSettings } = await import('../src/lib/advanced-reminders')

  const updated = await setAdvancedSettings({ noShowDetectionMin: 15, dndStartHour: 23 })
  assert(updated.noShowDetectionMin === 15, 'noShowDetectionMin = 15')
  assert(updated.dndStartHour === 23, 'dndStartHour = 23')

  // برگرداندن
  await setAdvancedSettings({ noShowDetectionMin: 10, dndStartHour: 22 })
  const restored = await getAdvancedSettings()
  assert(restored.noShowDetectionMin === 10, 'بازگشت به ۱۰')
  assert(restored.dndStartHour === 22, 'بازگشت به ۲۲')
}

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════')
  console.log('  تست یادآور پیشرفته v2')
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
