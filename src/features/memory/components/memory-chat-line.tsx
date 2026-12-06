import { BrainIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import type { ChatItem } from '@/features/workspace/types'
import { cn } from '@/lib/utils'

import { memoryLine, undoMemoryChange } from '../utils'

type MemoryChatLineProps = { sessionId: string; item: Extract<ChatItem, { kind: 'memory' }> }

export const MemoryChatLine = ({ sessionId, item }: MemoryChatLineProps) => {
  const [isUndoing, setIsUndoing] = useState(false)

  const handleUndo = async () => {
    setIsUndoing(true)
    await undoMemoryChange(sessionId, item.id)
    setIsUndoing(false)
  }

  return (
    <div className="flex min-h-6 items-center gap-1.5 text-xs text-muted-foreground">
      <BrainIcon className="size-3.5 shrink-0" />
      <span className={cn('min-w-0 truncate select-text', item.undone && 'line-through')} title={item.change.path}>
        {memoryLine(item.change)}
      </span>
      {item.undone ? (
        <span className="shrink-0">Undone</span>
      ) : (
        <Button
          variant="ghost"
          size="xs"
          disabled={isUndoing}
          onClick={() => void handleUndo()}
          className="shrink-0 text-muted-foreground"
        >
          Undo
        </Button>
      )}
    </div>
  )
}
