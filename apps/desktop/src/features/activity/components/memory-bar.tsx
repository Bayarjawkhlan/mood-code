import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { formatSize } from '@/features/worktrees/names'
import { cn } from '@/lib/utils'
import type { MemoryTotals } from '../types'

const share = (part: number, total: number) => (total > 0 ? `${Math.min(100, (part / total) * 100)}%` : '0%')

export const MemoryBar = ({ totals }: { totals: MemoryTotals }) => {
  const { t } = useLingui()

  const total = formatSize(totals.total)
  const parts = [
    { id: 'app', label: 'Mood Code', bytes: totals.app, colour: 'bg-chart-1' },
    { id: 'agents', label: <Trans>Agents</Trans>, bytes: totals.agents, colour: 'bg-chart-2' },
    { id: 'terminals', label: <Trans>Terminals</Trans>, bytes: totals.terminals, colour: 'bg-chart-3' }
  ]
  return (
    <div className='flex flex-col gap-2 rounded-md border p-2.5'>
      <div className='flex items-baseline justify-between text-xs text-muted-foreground'>
        <Trans context='RAM'>Memory</Trans>
        <span className='tabular-nums'>
          <Trans>{total} total</Trans>
        </span>
      </div>
      <div
        role='img'
        aria-label={t`Memory used by Mood Code, agents and terminals`}
        className='flex h-2 overflow-hidden rounded-full bg-muted'
      >
        {parts.map((part) => (
          <div key={part.id} className={part.colour} style={{ width: share(part.bytes, totals.total) }} />
        ))}
      </div>
      <div className='flex flex-wrap gap-x-3 gap-y-1'>
        {parts.map((part) => (
          <Legend key={part.id} colour={part.colour} label={part.label} bytes={part.bytes} />
        ))}
      </div>
    </div>
  )
}

const Legend = ({ colour, label, bytes }: { colour: string; label: ReactNode; bytes: number }) => (
  <span className='flex items-center gap-1.5 text-xs'>
    <span aria-hidden className={cn('size-2 rounded-full', colour)} />
    <span className='text-muted-foreground'>{label}</span>
    <span className='tabular-nums'>{formatSize(bytes)}</span>
  </span>
)
