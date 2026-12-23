import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import type { ChatItem } from '@/features/workspace/types'
import { HouseIcon } from 'lucide-react'
import { continueInProjectFolder, useThreadField } from '../utils'

type WorktreeNoticeProps = { threadId: string; item: Extract<ChatItem, { kind: 'notice' }> }

export const WorktreeNotice = ({ threadId, item }: WorktreeNoticeProps) => {
  const isStillGone = useThreadField(threadId, 'removedWorktree') !== undefined
  const isRunning = useThreadField(threadId, 'turnStartedAt') != null
  const isLast = useThreadField(threadId, 'items')?.at(-1)?.id === item.id

  return (
    <div className='flex flex-col items-start gap-2 border-l-2 border-bad py-0.5 pl-3 text-xs'>
      <span className='whitespace-pre-wrap text-bad select-text'>{item.text}</span>
      {isStillGone && isLast ? (
        <Button variant='outline' size='xs' disabled={isRunning} onClick={() => continueInProjectFolder(threadId)}>
          <HouseIcon />
          <Trans>Continue in the project folder</Trans>
        </Button>
      ) : null}
    </div>
  )
}
