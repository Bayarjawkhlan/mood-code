import type { TurnSubThreadsView } from '@mood-code/protocol'
import { turnChildCounts } from '@/features/orchestration/views'
import type { Thread } from '@/features/workspace/types'

// Turn end stops every run still going (spec desktop/0008 AC-12), so a running one always belongs to this turn.
export const turnSubThreads = (
  { turnStartedAt, subThreads }: Pick<Thread, 'turnStartedAt' | 'subThreads'>,
  children: Parameters<typeof turnChildCounts>[1] = []
): TurnSubThreadsView | null => {
  if (turnStartedAt === null) return null
  const started = subThreads.filter((sub) => sub.kind === 'subagent' && sub.createdAt >= turnStartedAt)
  const threads = turnChildCounts(turnStartedAt, children)
  if (started.length + threads.started === 0) return null
  return {
    running: started.filter((sub) => sub.status === 'running').length + threads.running,
    started: started.length + threads.started
  }
}
