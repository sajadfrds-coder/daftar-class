import { probeProviders } from '@/lib/ai-providers'
try {
  await probeProviders()
  console.log('probe OK')
} catch (e) {
  console.log('STACK:', e instanceof Error ? e.stack : String(e))
}
process.exit(0)
