import type { TurnSubThreadsView } from '@mood-code/protocol'
import type { Thread } from '@/features/workspace/types'

// Turn end stops every run still going (spec desktop/0008 AC-12), so a running one always belongs to this turn.
export const turnSubThreads = ({
  turnStartedAt,
  subThreads
}: Pick<Thread, 'turnStartedAt' | 'subThreads'>): TurnSubThreadsView | null => {
  if (turnStartedAt === null) return null
  const started = subThreads.filter((sub) => sub.kind === 'subagent' && sub.createdAt >= turnStartedAt)
  if (started.length === 0) return null
  return { running: started.filter((sub) => sub.status === 'running').length, started: started.length }
}
