import { useShallow } from 'zustand/react/shallow'
import { useMemo } from 'react'
import { useWorkspace } from '@/features/workspace/store'
import type { AgentKind } from '@/lib/ipc'
import { childThreadAsSubThread } from '../utils'
import { SubagentGroup } from './subagent-group'

type ChildThreadsGroupProps = { threadId: string; agent: AgentKind; threadIds: Array<string> }

export const ChildThreadsGroup = ({ threadId, agent, threadIds }: ChildThreadsGroupProps) => {
  const children = useWorkspace(useShallow((state) => state.threads.filter((thread) => threadIds.includes(thread.id))))

  const subThreads = useMemo(() => children.map(childThreadAsSubThread), [children])
  const agentOf = useMemo(() => new Map(children.map((child) => [child.id, child.agent])), [children])
  // A deleted sub-thread drops out; with none left there is nothing to open.
  if (subThreads.length === 0) return null
  return <SubagentGroup threadId={threadId} agent={agent} subThreads={subThreads} agentOf={agentOf} />
}
