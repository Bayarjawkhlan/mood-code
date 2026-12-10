import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { ChatItem } from '@/features/workspace/types'
import { useNow } from '@/hooks/use-now'
import { ChevronRightIcon, SendIcon } from 'lucide-react'
import { discardHandoff, editHandoff, sendHandoff, useThreadField } from '../utils'

const COUNTDOWN_TICK_MS = 1000

type HandoffDraftProps = { threadId: string; item: Extract<ChatItem, { kind: 'handoff' }> }

export const HandoffDraft = ({ threadId, item }: HandoffDraftProps) => {
  const { t } = useLingui()
  const isRunning = useThreadField(threadId, 'turnStartedAt') != null
  const now = useNow(item.sendAt === null ? undefined : COUNTDOWN_TICK_MS)

  const [text, setText] = useState(item.text)
  const [isOpen, setIsOpen] = useState(item.sendAt === null)

  const stopCountdown = () => {
    if (item.sendAt !== null) editHandoff(threadId, item.id, text)
  }

  const handleToggle = (event: React.SyntheticEvent<HTMLDetailsElement>) => {
    setIsOpen(event.currentTarget.open)
    if (event.currentTarget.open) stopCountdown()
  }

  const handleBlur = () => {
    if (text !== item.text) editHandoff(threadId, item.id, text)
  }

  const seconds = item.sendAt === null ? null : Math.max(0, Math.ceil((item.sendAt - now) / 1000))
  const { target } = item
  return (
    <details
      open={isOpen}
      onToggle={handleToggle}
      className='group ml-auto w-full max-w-[85%] min-w-0 rounded-lg border bg-secondary/60 text-sm'
    >
      <summary className='flex cursor-default list-none items-center gap-1.5 px-3 py-2 text-muted-foreground'>
        <ChevronRightIcon className='size-3 shrink-0 transition-transform group-open:rotate-90' />
        <span className='min-w-0 flex-1 truncate'>
          <Trans>
            Hand-off to <span className='text-foreground'>{target}</span>
          </Trans>
        </span>
        {seconds !== null ? (
          <span className='shrink-0 text-xs tabular-nums'>
            <Trans>Sends in {seconds} s</Trans>
          </span>
        ) : null}
      </summary>
      <div className='flex flex-col gap-2 border-t px-3 py-2'>
        <p className='text-xs text-muted-foreground'>
          <Trans>The new agent starts with this message. Add a line or change it before it sends.</Trans>
        </p>
        <Textarea
          aria-label={t`Hand-off message`}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onFocus={stopCountdown}
          onBlur={handleBlur}
          className='max-h-80 min-h-40 font-mono text-xs'
        />
        <div className='flex justify-end gap-1.5'>
          <Button variant='ghost' size='xs' onClick={() => discardHandoff(threadId, item.id)}>
            <Trans>Discard</Trans>
          </Button>
          <Button
            size='xs'
            disabled={isRunning || text.trim() === ''}
            onClick={() => sendHandoff(threadId, item.id, text)}
          >
            <SendIcon />
            <Trans>Send</Trans>
          </Button>
        </div>
      </div>
    </details>
  )
}
