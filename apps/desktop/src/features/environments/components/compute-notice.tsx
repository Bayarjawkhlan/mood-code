import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { useEditor } from '@/features/editor/store'
import { runHere } from '@/features/threads/utils'
import type { ChatItem, SyncConflict } from '@/features/workspace/types'
import { ColumnsIcon, LaptopIcon } from 'lucide-react'

type ComputeNoticeProps = { threadId: string; item: Extract<ChatItem, { kind: 'notice' }> }

export const ComputeNotice = ({ threadId, item }: ComputeNoticeProps) => {
  const { t } = useLingui()
  const openCompare = useEditor((state) => state.openCompare)

  const conflictLabel = (conflict: SyncConflict) => {
    switch (conflict.kind) {
      case 'changed':
        return t`changed on both`
      case 'deleted':
        return t`deleted by the agent, kept here`
      case 'unsafe':
        return t`behind a symlink here, not written`
    }
  }

  return (
    <div className='flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive'>
      <span className='whitespace-pre-wrap select-text'>{item.text}</span>
      {item.conflicts && item.conflicts.length > 0 ? (
        <ul className='flex flex-col gap-1 text-foreground'>
          {item.conflicts.map((conflict) => {
            const { root } = item
            const { copy } = conflict
            return (
              <li key={conflict.path} className='flex min-w-0 items-center gap-2'>
                <span className='min-w-0 flex-1 truncate font-mono'>{conflict.path}</span>
                <span className='shrink-0 text-muted-foreground'>{conflictLabel(conflict)}</span>
                {root && copy ? (
                  <Button variant='outline' size='xs' onClick={() => openCompare(root, conflict.path, copy)}>
                    <ColumnsIcon />
                    <Trans>Compare</Trans>
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
      {item.action?.kind === 'runHere' ? (
        <div>
          <Button variant='outline' size='xs' onClick={() => runHere(threadId)}>
            <LaptopIcon />
            <Trans>Run on This Mac</Trans>
          </Button>
        </div>
      ) : null}
    </div>
  )
}
