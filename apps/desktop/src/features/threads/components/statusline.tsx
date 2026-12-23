import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { useWorkspace } from '@/features/workspace/store'
import { cn } from '@/lib/utils'
import { formatCost } from '../tool-runs'

type StatuslineCellProps = { children: ReactNode; isPadded?: boolean; className?: string }

export const StatuslineCell = ({ children, isPadded = false, className }: StatuslineCellProps) => (
  <div
    className={cn(
      'flex min-w-0 shrink items-center overflow-hidden border-r border-line [&>svg]:size-3 [&>svg]:shrink-0',
      isPadded && 'gap-1.5 px-2',
      className
    )}
  >
    {children}
  </div>
)

export const TurnStats = ({ threadId }: { threadId: string }) => {
  const { t } = useLingui()
  const turns = useWorkspace(
    (state) =>
      state.threads.find((thread) => thread.id === threadId)?.items.filter((item) => item.kind === 'user').length
  )
  const costUsd = useWorkspace((state) => {
    const items = state.threads.find((thread) => thread.id === threadId)?.items ?? []
    let total: number | null = null
    for (const item of items) {
      const cost = item.kind === 'user' ? (item.turn?.costUsd ?? null) : null
      if (cost !== null) total = (total ?? 0) + cost
    }
    return total
  })

  if (!turns) return null

  const cost = costUsd === null ? null : formatCost(costUsd)
  return (
    <div className='flex shrink-0 items-center gap-3 px-2.5 tabular-nums'>
      <span>
        <Trans>turn {turns}</Trans>
      </span>
      {cost === null ? null : (
        <span className='text-foreground' title={t`Cost of this thread so far`}>
          {cost}
        </span>
      )}
    </div>
  )
}
