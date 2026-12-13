import { Trans } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { ContextMenuCheckboxItem, ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { CornerLeftUpIcon, GitMergeIcon } from 'lucide-react'
import { mergeIntoParent, setWakeOnResults } from '../utils'

type SubThreadContextItemsProps = { thread: Thread }

export const SubThreadContextItems = ({ thread }: SubThreadContextItemsProps) => {
  const navigate = useNavigate()
  const parentId = thread.parent?.threadId ?? null
  const parentExists = useWorkspace((state) => parentId !== null && state.threads.some((item) => item.id === parentId))
  const hasSubThreads = useWorkspace((state) => state.threads.some((item) => item.parent?.threadId === thread.id))

  if (!parentExists && !hasSubThreads) return null
  const canMerge =
    parentExists && thread.parent?.workspace === 'own' && thread.worktree?.path != null && thread.bot === undefined
  return (
    <>
      <ContextMenuSeparator />
      {parentExists && parentId ? (
        <ContextMenuItem onSelect={() => void navigate({ to: '/threads/$threadId', params: { threadId: parentId } })}>
          <CornerLeftUpIcon />
          <Trans>Open parent thread</Trans>
        </ContextMenuItem>
      ) : null}
      {canMerge ? (
        <ContextMenuItem disabled={thread.turnStartedAt !== null} onSelect={() => void mergeIntoParent(thread.id)}>
          <GitMergeIcon />
          <Trans>Merge into parent</Trans>
        </ContextMenuItem>
      ) : null}
      {hasSubThreads ? (
        <ContextMenuCheckboxItem
          checked={thread.wakeOnResults !== false}
          onCheckedChange={(checked) => setWakeOnResults(thread.id, checked)}
        >
          <Trans>Wake on sub-thread results</Trans>
        </ContextMenuCheckboxItem>
      ) : null}
    </>
  )
}
