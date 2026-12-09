import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { ImportDialog } from '@/features/schedules/components/import-dialog'
import { ScheduleCard } from '@/features/schedules/components/schedule-card'
import { ScheduleDialog } from '@/features/schedules/components/schedule-dialog'
import { useSchedules } from '@/features/schedules/store'
import { PageHeader } from '@/features/shell/components/page-header'
import { ClockIcon, DownloadIcon, PlusIcon } from 'lucide-react'

export const Route = createFileRoute('/schedules')({ component: Page })

function Page() {
  const navigate = useNavigate()

  const schedules = useSchedules((state) => state.schedules)
  const isCreating = useSchedules((state) => state.isCreateOpen)
  const setIsCreating = useSchedules((state) => state.setCreateOpen)

  const [isImporting, setIsImporting] = useState(false)

  return (
    <div className='flex h-full min-w-0 flex-col'>
      <PageHeader>
        <h1 className='text-sm font-medium'>
          <Trans>Schedules</Trans>
        </h1>
        <div className='ml-auto flex items-center gap-1.5'>
          <Button variant='ghost' size='sm' onClick={() => setIsImporting(true)}>
            <DownloadIcon />
            <Trans>Import from Claude desktop</Trans>
          </Button>
          <Button size='sm' onClick={() => setIsCreating(true)}>
            <PlusIcon />
            <Trans>New schedule</Trans>
          </Button>
        </div>
      </PageHeader>
      <div className='min-h-0 flex-1 overflow-y-auto p-4'>
        {schedules.length === 0 ? (
          <Empty className='h-full'>
            <EmptyHeader>
              <EmptyMedia variant='icon'>
                <ClockIcon />
              </EmptyMedia>
              <EmptyTitle>
                <Trans>No schedules yet</Trans>
              </EmptyTitle>
              <EmptyDescription>
                <Trans>
                  A schedule runs an agent on its own at set times, like a morning summary or a nightly check. Each run
                  is a thread you can open.
                </Trans>
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size='sm' onClick={() => setIsCreating(true)}>
                <PlusIcon />
                <Trans>New schedule</Trans>
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <div className='grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3'>
            {schedules.map((schedule) => (
              <ScheduleCard key={schedule.id} schedule={schedule} />
            ))}
          </div>
        )}
      </div>
      {isCreating ? (
        <ScheduleDialog
          schedule={null}
          onClose={() => setIsCreating(false)}
          onCreated={(schedule) =>
            void navigate({
              to: '/schedules/$scheduleId',
              params: { scheduleId: schedule.id }
            })
          }
        />
      ) : null}
      {isImporting ? <ImportDialog onClose={() => setIsImporting(false)} /> : null}
    </div>
  )
}
