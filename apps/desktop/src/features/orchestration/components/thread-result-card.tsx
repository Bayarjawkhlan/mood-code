import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { useIsWorker } from '@/features/bots/utils'
import { ChatItemView } from '@/features/threads/components/chat-items'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { ChatItem } from '@/features/workspace/types'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { SplitIcon } from 'lucide-react'
import { RESULT_LABELS } from '../labels'
import { withoutDataMarks } from '../views'

type ThreadResultCardProps = { item: Extract<ChatItem, { kind: 'threadResult' }> }

export const ThreadResultCard = ({ item }: ThreadResultCardProps) => {
  const exists = useWorkspace((state) => state.threads.some((thread) => thread.id === item.threadId))
  const isWorker = useIsWorker(item.threadId)
  const translate = useTranslate()
  const { title } = item

  return (
    <div className='rounded-lg border bg-muted/30 text-sm'>
      <div className='flex flex-wrap items-center gap-x-1.5 border-b px-3 py-1.5 text-xs text-muted-foreground'>
        <SplitIcon aria-hidden className='size-3.5 shrink-0' />
        <span title={title} className='min-w-0 flex-1 basis-48 truncate'>
          {isWorker ? <Trans>Worker “{title}”</Trans> : <Trans>Sub-thread “{title}”</Trans>}
        </span>
        {item.status ? (
          <span className={cn('shrink-0', item.status !== 'completed' && 'text-destructive')}>
            {translate(RESULT_LABELS[item.status])}
          </span>
        ) : null}
        {item.delivered ? null : (
          <span className='shrink-0'>
            <Trans>not sent to the agent yet</Trans>
          </span>
        )}
        {exists ? (
          <Button variant='ghost' size='xs' onClick={() => openThreadById(item.threadId)}>
            <Trans>Open</Trans>
          </Button>
        ) : null}
      </div>
      <div className='px-3 py-2'>
        <ChatItemView item={{ id: item.id, kind: 'assistant', text: withoutDataMarks(item.text) }} />
      </div>
    </div>
  )
}
