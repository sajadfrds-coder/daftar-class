import { PrismaClient } from '@prisma/client'
const db = new PrismaClient()
for (const k of ['publicBaseUrl', 'telegram']) {
  const r = await db.setting.findUnique({ where: { key: k }, select: { value: true } })
  if (!r) { console.log(`${k}: NOT SET`); continue }
  const v = r.value as string
  if (k === 'telegram') {
    const t = JSON.parse(v) as Record<string, unknown>
    console.log(`telegram.relayUrl = ${t.relayUrl}`)
    console.log(`telegram.webhookUrl = ${t.webhookUrl}`)
    console.log(`telegram.pollEnabled = ${t.pollEnabled}`)
  } else {
    console.log(`${k} = ${v} (len ${v.length})`)
  }
}
await db.$disconnect()
