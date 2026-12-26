import { type ReactNode, useCallback, useState } from 'react'

import type { SubThreadView } from '@mood-code/protocol'

import { ChatItem } from '@/features/chat/chat-item'
import { SubagentGroup } from '@/features/chat/subagent-group'
import { ToolRun } from '@/features/chat/tool-run'
import type { ChatRow, UserItem } from '@/features/chat/utils'
import { ChangesCard } from '@/features/git/changes-card'

type Options = {
  threadId: string
  agent: string
  subViews: ReadonlyMap<string, SubThreadView>
  onHoldPrompt?: (item: UserItem) => void
}

export function useChatRow({ threadId, agent, subViews, onHoldPrompt }: Options) {
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set())

  const toggleGroup = useCallback((id: string) => {
    setOpenGroups((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }, [])

  // A work fold holds only the other kinds, so this never has to render one.
  const renderRow = useCallback(
    (row: ChatRow, footer: boolean): ReactNode => {
      switch (row.kind) {
        case 'subagents':
          return (
            <SubagentGroup
              id={row.id}
              threadId={threadId}
              agent={agent}
              members={row.members}
              views={subViews}
              open={openGroups.has(row.id)}
              onToggle={toggleGroup}
            />
          )
        case 'run':
          return <ToolRun items={row.items} />
        case 'work':
          return null
        case 'changes':
          return <ChangesCard threadId={threadId} changes={row.changes} />
        case 'item':
          return <ChatItem item={row.item} threadId={threadId} footer={footer} onHoldPrompt={onHoldPrompt} />
      }
    },
    [agent, onHoldPrompt, openGroups, subViews, threadId, toggleGroup]
  )

  return { renderRow, openGroups }
}
