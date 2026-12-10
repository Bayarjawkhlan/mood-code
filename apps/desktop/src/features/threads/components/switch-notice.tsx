import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import type { ChatItem } from '@/features/workspace/types'
import { ArrowLeftRightIcon } from 'lucide-react'
import { switchBack, useThreadField } from '../utils'

type SwitchNoticeProps = { threadId: string; item: Extract<ChatItem, { kind: 'notice' }> }

// Only the latest switch line offers Switch back, and only while the thread is still away from its own account.
export const SwitchNotice = ({ threadId, item }: SwitchNoticeProps) => {
  const fallback = useThreadField(threadId, 'fallback')
  const isRunning = useThreadField(threadId, 'turnStartedAt') != null
  const isLatest =
    useThreadField(threadId, 'items')?.findLast(
      (candidate) => candidate.kind === 'notice' && candidate.action?.kind === 'switchBack'
    )?.id === item.id

  return (
    <div className='flex items-center gap-2 text-xs text-muted-foreground'>
      <ArrowLeftRightIcon aria-hidden className='size-3.5 shrink-0' />
      <span className='min-w-0 flex-1 whitespace-pre-wrap select-text'>{item.text}</span>
      {fallback && isLatest ? (
        <Button
          variant='ghost'
          size='xs'
          disabled={isRunning}
          onClick={() => void switchBack(threadId, { auto: false })}
        >
          <Trans>Switch back</Trans>
        </Button>
      ) : null}
    </div>
  )
}
