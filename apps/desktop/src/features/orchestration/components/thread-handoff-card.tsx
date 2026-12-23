import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { ThreadHandoffItem } from '@/features/workspace/types'
import { ArrowRightLeftIcon, ChevronRightIcon } from 'lucide-react'
import { answerHandoff } from '../utils'

type ThreadHandoffCardProps = { threadId: string; item: ThreadHandoffItem }

export const ThreadHandoffCard = ({ threadId, item }: ThreadHandoffCardProps) => {
  const sentToExists = useWorkspace((state) => state.threads.some((thread) => thread.id === item.sentTo))
  const [isAnswering, setAnswering] = useState(false)

  const answer = async (isAgreed: boolean) => {
    setAnswering(true)
    await answerHandoff(threadId, item.id, isAgreed)
    setAnswering(false)
  }

  const { title, sentTo } = item
  return (
    <div className='rounded border border-line text-[13px]'>
      <div className='flex items-center gap-1.5 px-2.5 py-1.5'>
        <ArrowRightLeftIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
        <span className='min-w-0 flex-1 truncate'>
          {item.status === 'sent' ? (
            <Trans>Handed off to “{title}”</Trans>
          ) : item.status === 'declined' ? (
            <Trans>You declined the hand-off to “{title}”</Trans>
          ) : item.targetId === null ? (
            <Trans>Hand this work to a new thread, “{title}”?</Trans>
          ) : (
            <Trans>Hand this work to the thread “{title}”?</Trans>
          )}
        </span>
        {item.status === 'asking' ? (
          <>
            <Button size='xs' disabled={isAnswering} onClick={() => void answer(true)}>
              <Trans>Hand off</Trans>
            </Button>
            <Button size='xs' variant='secondary' disabled={isAnswering} onClick={() => void answer(false)}>
              <Trans>Decline</Trans>
            </Button>
          </>
        ) : sentTo !== null && sentToExists ? (
          <Button variant='ghost' size='xs' onClick={() => openThreadById(sentTo)}>
            <Trans>Open</Trans>
          </Button>
        ) : null}
      </div>
      <details open={item.status === 'asking'} className='group border-t border-line px-2.5 py-1.5'>
        <summary className='flex w-fit cursor-default list-none items-center gap-1 text-xs text-muted-foreground'>
          <Trans>What the other agent gets</Trans>
          <ChevronRightIcon className='size-3 shrink-0 transition-transform group-open:rotate-90' />
        </summary>
        <pre className='mt-1.5 max-h-80 overflow-auto rounded-[3px] bg-raise px-2.5 py-2 font-mono text-[11.5px] whitespace-pre-wrap text-fg2 select-text'>
          {item.text}
        </pre>
      </details>
    </div>
  )
}
