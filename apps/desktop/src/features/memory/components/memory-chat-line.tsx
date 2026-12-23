import { useLingui } from '@lingui/react'
import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useWorkspace } from '@/features/workspace/store'
import type { ChatItem } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { BrainIcon } from 'lucide-react'
import { memoryLine, undoMemoryChange } from '../utils'

type MemoryChatLineProps = { threadId: string; item: Extract<ChatItem, { kind: 'memory' }> }

export const MemoryChatLine = ({ threadId, item }: MemoryChatLineProps) => {
  useLingui()
  const projectName = useWorkspace((state) => {
    const projectId = state.threads.find((thread) => thread.id === threadId)?.projectId
    return state.projects.find((project) => project.id === projectId)?.name
  })

  const [isUndoing, setIsUndoing] = useState(false)

  const handleUndo = async () => {
    setIsUndoing(true)
    await undoMemoryChange(threadId, item.id)
    setIsUndoing(false)
  }

  const line = memoryLine(item.change, projectName)
  return (
    <div className='flex min-h-6 items-center gap-1.5 text-xs text-muted-foreground'>
      <BrainIcon className='size-3.5 shrink-0' />
      <span className={cn('min-w-0 truncate select-text', item.undone && 'line-through')} title={line}>
        {line}
      </span>
      {item.undone ? (
        <span className='shrink-0'>
          <Trans>Undone</Trans>
        </span>
      ) : (
        <Button
          variant='ghost'
          size='xs'
          disabled={isUndoing}
          onClick={() => void handleUndo()}
          className='shrink-0 text-muted-foreground'
        >
          <Trans>Undo</Trans>
        </Button>
      )}
    </div>
  )
}
