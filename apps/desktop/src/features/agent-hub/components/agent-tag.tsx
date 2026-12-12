import type { HubAgentId } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { useHub } from '../store'

export const AgentTag = ({ id, className }: { id: HubAgentId; className?: string }) => {
  const agent = useHub((state) => state.agents?.agents.find((candidate) => candidate.id === id))

  return (
    <span
      title={agent?.name ?? id}
      className={cn(
        'inline-flex h-4 min-w-5 shrink-0 items-center justify-center rounded-[3px] border border-line2 px-0.5 font-mono text-[9.5px] leading-none text-fg2',
        className
      )}
    >
      {agent?.tag ?? id.slice(0, 2).toUpperCase()}
    </span>
  )
}

export const AgentTags = ({ ids }: { ids: ReadonlyArray<HubAgentId> }) => (
  <span className='flex shrink-0 items-center gap-1'>
    {[...new Set(ids)].map((id) => (
      <AgentTag key={id} id={id} />
    ))}
  </span>
)
