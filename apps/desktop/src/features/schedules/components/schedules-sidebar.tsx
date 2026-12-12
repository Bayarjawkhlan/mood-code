import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { BotTriggerCards } from '@/features/bots/components/bot-trigger-cards'
import { ClockIcon, LayoutTemplateIcon, PlusIcon } from 'lucide-react'
import { useSchedules } from '../store'
import { ScheduleCard } from './schedule-card'

type SchedulesSidebarProps = { openScheduleId: string | null }

export const SchedulesSidebar = ({ openScheduleId }: SchedulesSidebarProps) => {
  const { t } = useLingui()
  const schedules = useSchedules((state) => state.schedules)
  const setCreateOpen = useSchedules((state) => state.setCreateOpen)

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      {schedules.length === 0 ? (
        <Empty className='min-h-0 flex-1 px-4'>
          <EmptyHeader>
            <EmptyMedia variant='icon'>
              <ClockIcon />
            </EmptyMedia>
            <EmptyTitle className='text-[13px]'>
              <Trans>No automations yet</Trans>
            </EmptyTitle>
            <EmptyDescription className='text-xs'>
              <Trans>
                An automation runs an agent on its own at set times, like a morning summary or a nightly check.
              </Trans>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className='gap-1.5'>
            <Button size='sm' onClick={() => setCreateOpen(true)}>
              <PlusIcon />
              <Trans>New automation</Trans>
            </Button>
            <Button size='sm' variant='ghost' onClick={() => setCreateOpen(true, true)}>
              <LayoutTemplateIcon />
              <Trans>Use a template</Trans>
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ul aria-label={t`Automations`} className='flex min-h-0 flex-1 flex-col overflow-y-auto pb-2.5'>
          {schedules.map((schedule) => (
            <ScheduleCard key={schedule.id} schedule={schedule} isOpen={schedule.id === openScheduleId} />
          ))}
        </ul>
      )}
      <BotTriggerCards />
    </div>
  )
}
