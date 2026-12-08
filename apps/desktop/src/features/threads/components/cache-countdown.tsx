import { Plural } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { cn } from '@/lib/utils'
import { TimerIcon } from 'lucide-react'
import { PROMPT_CACHE_TTL_MS, cacheMsLeft, formatCacheCountdown } from '../prompt-cache'

const TICK_MS = 1000
const TTL_MINUTES = PROMPT_CACHE_TTL_MS / 60_000

export const CacheCountdown = ({ threadId }: { threadId: string }) => {
  const isOn = useSettings((state) => state.cacheCountdown)
  const endedAt = useWorkspace((state) => {
    const thread = state.threads.find((item) => item.id === threadId)
    return thread?.agent === 'claude' && thread.turnStartedAt === null ? thread.lastTurnEndedAt : null
  })

  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!isOn || endedAt === null) return
    const tick = () => {
      const current = Date.now()
      setNow(current)
      if (cacheMsLeft(endedAt, current) === 0) window.clearInterval(timer)
    }
    const timer = window.setInterval(tick, TICK_MS)
    tick()
    return () => window.clearInterval(timer)
  }, [isOn, endedAt])

  if (!isOn || endedAt === null) return null

  const msLeft = cacheMsLeft(endedAt, now)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className={cn(
            'flex shrink-0 items-center gap-1 rounded-md px-1.5 text-xs tabular-nums focus-ring',
            msLeft > 0 ? 'text-foreground' : 'text-muted-foreground/60'
          )}
        >
          <TimerIcon className='size-3.5 shrink-0' />
          {formatCacheCountdown(msLeft)}
        </span>
      </TooltipTrigger>
      <TooltipContent side='top'>
        <Plural
          value={TTL_MINUTES}
          one='Prompt cache stays warm for # minute after the last turn'
          other='Prompt cache stays warm for # minutes after the last turn'
        />
      </TooltipContent>
    </Tooltip>
  )
}
