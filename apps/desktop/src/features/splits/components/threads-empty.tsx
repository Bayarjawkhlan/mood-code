import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { useNewThread } from '@/features/new-thread/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { MessagesSquareIcon, PlusIcon } from 'lucide-react'

export const ThreadsEmpty = () => {
  const { t } = useLingui()
  const openNewThread = useNewThread((state) => state.open)

  return (
    <Empty className='h-full'>
      <EmptyHeader>
        <EmptyMedia variant='icon'>
          <MessagesSquareIcon />
        </EmptyMedia>
        <EmptyTitle>
          <Trans>No thread open</Trans>
        </EmptyTitle>
        <EmptyDescription>
          <Trans>Pick a thread in the sidebar, or start a new one.</Trans>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <IconTooltip label={t`New thread`} command='thread.new'>
          <Button size='sm' onClick={() => openNewThread()}>
            <PlusIcon />
            <Trans>New thread</Trans>
          </Button>
        </IconTooltip>
      </EmptyContent>
    </Empty>
  )
}
