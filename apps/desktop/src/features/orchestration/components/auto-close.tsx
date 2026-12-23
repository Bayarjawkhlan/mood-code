import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { formatTimer } from '@/features/threads/tool-runs'
import { useThreadField } from '@/features/threads/utils'
import { useNow } from '@/hooks/use-now'
import { FileDiffIcon, TimerIcon } from 'lucide-react'
import { useAutoClose } from '../store'
import { keepSubThreadOpen } from '../utils'

const TICK_MS = 1000

export const TimeLeft = ({ closesAt }: { closesAt: number }) => {
  const now = useNow(TICK_MS)

  return <span className='tabular-nums'>{formatTimer(closesAt - now)}</span>
}

type UnmergedFlagProps = { files: number | undefined }

export const UnmergedFlag = ({ files }: UnmergedFlagProps) => {
  const { t } = useLingui()

  if (files === undefined) return null
  const label = t`${plural(files, { one: '# changed file', other: '# changed files' })} not merged into the parent`
  return (
    <IconTooltip label={label}>
      <span
        role='img'
        aria-label={label}
        className='pointer-events-auto relative inline-flex shrink-0 items-center text-git-modified'
      >
        <FileDiffIcon className='size-3' />
      </span>
    </IconTooltip>
  )
}

type AutoCloseNoticeProps = { threadId: string }

export const AutoCloseNotice = ({ threadId }: AutoCloseNoticeProps) => {
  const closesAt = useAutoClose((state) => state.closesAt[threadId])
  const parent = useThreadField(threadId, 'parent')

  const isHeld = useAutoClose((state) => state.heldId === threadId)

  if (closesAt === undefined && !isHeld) return null
  return (
    <div className='mb-2 flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground'>
      <TimerIcon aria-hidden className='size-3.5 shrink-0' />
      <span className='min-w-0 flex-1 truncate'>
        {closesAt === undefined ? (
          <Trans>This sub-thread is finished and closes two minutes after you leave it.</Trans>
        ) : (
          <Trans>
            This sub-thread is finished and closes in <TimeLeft closesAt={closesAt} />
          </Trans>
        )}
      </span>
      <UnmergedFlag files={parent?.unmerged} />
      <Button variant='ghost' size='xs' onClick={() => keepSubThreadOpen(threadId)}>
        <Trans>Keep open</Trans>
      </Button>
    </div>
  )
}
