import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useCapabilities } from '@/features/models/store'
import { ThreadCard } from '@/features/threads/components/thread-card'
import { useForkThread, useThreadField } from '@/features/threads/utils'
import { useThreadLocation } from '@/features/workspace/utils'
import { MoreHorizontalIcon } from 'lucide-react'
import { BarButton } from './bar-button'

export const ThreadCardButton = ({ threadId }: { threadId: string }) => {
  const { t } = useLingui()

  const subThreads = useThreadField(threadId, 'subThreads')
  const agent = useThreadField(threadId, 'agent')
  const environmentId = useThreadField(threadId, 'environmentId')
  const capabilities = useCapabilities(agent)
  const location = useThreadLocation(threadId)
  const fork = useForkThread(threadId)

  const [isOpen, setIsOpen] = useState(false)

  if (!subThreads) return null

  const onFork = capabilities?.fork && environmentId === undefined ? () => void fork(null) : undefined
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <BarButton label={t`Thread actions`} isActive={isOpen}>
          <MoreHorizontalIcon />
        </BarButton>
      </PopoverTrigger>
      <PopoverContent align='end' className='w-auto bg-transparent p-0 shadow-none ring-0'>
        <ThreadCard
          threadId={threadId}
          location={location}
          subThreads={subThreads}
          onFork={onFork}
          onAction={() => setIsOpen(false)}
          className='bg-popover backdrop-blur-none'
        />
      </PopoverContent>
    </Popover>
  )
}
