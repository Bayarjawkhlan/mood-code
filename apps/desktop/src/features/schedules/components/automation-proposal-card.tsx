import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { MarkedText } from '@/features/bots/components/marked-text'
import { ReviewText } from '@/features/bots/components/review-text'
import { showPage } from '@/features/shell/utils'
import type { AutomationProposalItem } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { ClockIcon } from 'lucide-react'
import { useSchedules } from '../store'
import { answerAutomationProposal } from '../tools'

type AutomationProposalCardProps = { threadId: string; item: AutomationProposalItem }

export const AutomationProposalCard = ({ threadId, item }: AutomationProposalCardProps) => {
  const exists = useSchedules((state) => state.schedules.some((schedule) => schedule.id === item.scheduleId))
  const openSchedule = useSchedules((state) => state.openSchedule)

  const [isAnswering, setAnswering] = useState(false)

  const answer = async (isAllowed: boolean) => {
    setAnswering(true)
    await answerAutomationProposal(threadId, item.id, isAllowed)
    setAnswering(false)
  }

  const handleOpen = () => {
    if (item.scheduleId === null) return
    openSchedule(item.scheduleId)
    showPage('schedules')
  }

  const { action, details, name, sentence, status } = item
  const isAsking = status === 'asking'
  return (
    <section className={cn('rounded-[3px] border text-[13px]', isAsking ? 'border-warn/50' : 'border-line')}>
      <div className='flex items-center gap-1.5 border-b border-line px-3 py-1.5'>
        <ClockIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
        <h3 className='min-w-0 flex-1 truncate font-medium'>
          {action === 'create' ? (
            <Trans>New automation “{name}”</Trans>
          ) : action === 'update' ? (
            <Trans>Change the automation “{name}”</Trans>
          ) : action === 'delete' ? (
            <Trans>Delete the automation “{name}”</Trans>
          ) : (
            <Trans>Run the automation “{name}” now</Trans>
          )}
        </h3>
        {status === 'allowed' && exists ? (
          <Button variant='ghost' size='xs' onClick={handleOpen}>
            <Trans>Open</Trans>
          </Button>
        ) : null}
      </div>
      <div className='flex flex-col gap-2.5 px-3 py-2.5'>
        <p className='text-foreground'>
          <MarkedText text={sentence} />
        </p>
        {details.length === 0 ? null : (
          <dl className='grid grid-cols-[minmax(96px,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12.5px]'>
            {details.map((detail) => (
              <div key={detail.label} className='contents'>
                <dt className='text-muted-foreground'>{detail.label}</dt>
                <dd className={cn('wrap-anywhere whitespace-pre-wrap select-text', detail.isRisky && 'text-warn')}>
                  {detail.isExact ? (
                    <ReviewText text={detail.text} className={detail.isRisky && 'border-warn/50 text-warn'} />
                  ) : (
                    <MarkedText text={detail.text} />
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {isAsking ? (
          <div className='flex items-center gap-1.5'>
            <Button size='sm' disabled={isAnswering} onClick={() => void answer(true)}>
              {action === 'create' ? (
                <Trans>Create it</Trans>
              ) : action === 'update' ? (
                <Trans>Change it</Trans>
              ) : action === 'delete' ? (
                <Trans>Delete it</Trans>
              ) : (
                <Trans>Run it</Trans>
              )}
            </Button>
            <Button size='sm' variant='secondary' disabled={isAnswering} onClick={() => void answer(false)}>
              <Trans>No</Trans>
            </Button>
          </div>
        ) : (
          <p className='text-[12px] text-muted-foreground'>
            {status === 'allowed' ? (
              <Trans>You said yes.</Trans>
            ) : status === 'declined' ? (
              <Trans>You said no.</Trans>
            ) : (
              <Trans>Nothing was changed. Ask the agent again if you still want it.</Trans>
            )}
          </p>
        )}
      </div>
    </section>
  )
}
