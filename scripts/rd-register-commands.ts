/**
 * Register the bot's command menu (setMyCommands) — run once after v12 deploy.
 */
import { setupBotMenu } from '@/lib/telegram'

async function main() {
  const ok = await setupBotMenu()
  console.log(ok ? 'menu commands registered OK' : 'FAILED')
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
