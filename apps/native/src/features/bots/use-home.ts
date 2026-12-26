import { useEffect } from 'react'

import { unwatchBotHome, watchBotHome } from '@/connection/sync'
import { useBotHome } from '@/stores/bots'

export function useWatchedHome(botId: string, shown = true) {
  useEffect(() => {
    if (!shown) return
    watchBotHome(botId)
    return () => unwatchBotHome(botId)
  }, [botId, shown])
  return useBotHome(botId)
}
