import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
const keys = await db.setting.findMany({ select: { key: true } })
console.log('settings keys:', keys.map(k => k.key).join(', '))
const t = await db.setting.findUnique({ where: { key: 'telegram' } })
if (t) {
  const v = JSON.parse(t.value)
  console.log('telegram config: botToken?', Boolean(v.botToken), '| teacherChatId?', Boolean(v.teacherChatId), '| webhookSecret?', Boolean(v.webhookSecret), '| channel?', Boolean(v.channelChatId))
}
const aiKeys = await db.setting.findUnique({ where: { key: 'aiKeys' } })
if (aiKeys) {
  const v = JSON.parse(aiKeys.value)
  console.log('aiKeys:', JSON.stringify(v).slice(0, 400))
}
const aiSet = await db.setting.findUnique({ where: { key: 'aiSettings' } })
if (aiSet) console.log('aiSettings:', aiSet.value.slice(0, 300))
const [s, task, sess, dt, conv, sub] = await Promise.all([
  db.student.count(), db.task.count(), db.session.count(), db.dailyText.count(), db.aIConversation.count(), db.submission.count()
])
console.log(`students=${s} tasks=${task} sessions=${sess} dailyTexts=${dt} aiConvs=${conv} submissions=${sub}`)
const sample = await db.student.findFirst({ select: { name: true, telegramChatId: true, permissions: true, archived: false } })
console.log('sample student:', JSON.stringify(sample))
await db.$disconnect()
