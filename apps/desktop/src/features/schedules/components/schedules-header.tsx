import { Plural, Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { EVERYWHERE } from '@/features/inbox/constants'
import { useUpcomingRuns } from '@/features/inbox/utils'
import { PageHeader } from '@/features/shell/components/page-header'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { DownloadIcon, PlusIcon } from 'lucide-react'
import { PREVIEW_REFRESH_MS } from '../constants'
import { useSchedules } from '../store'
import { formatWhen } from '../utils'

export const SchedulesHeader = ({ onImport }: { onImport: () => void }) => {
  const schedules = useSchedules((state) => state.schedules)
  const setCreateOpen = useSchedules((state) => state.setCreateOpen)
  const upcoming = useUpcomingRuns(EVERYWHERE)
  const now = useNow(PREVIEW_REFRESH_MS)
  useDateFormat()

  const total = schedules.length
  const active = schedules.filter((schedule) => schedule.enabled).length
  const nextAt = upcoming[0]?.at
  const when = nextAt === undefined ? null : formatWhen(nextAt, now)
  return (
    <PageHeader>
      <div className='flex min-w-0 flex-1 flex-col'>
        <h1 className='text-lg leading-6 font-semibold text-foreground'>
          <Trans>Automations</Trans>
        </h1>
        <p className='font-mono text-[11.5px] text-muted-foreground'>
          <Plural value={total} one='# automation' other='# automations' />
          {' · '}
          <Plural value={active} one='# active' other='# active' />
          {when === null ? null : (
            <>
              {' · '}
              <Trans>next run {when}</Trans>
            </>
          )}
        </p>
      </div>
      <Button variant='outline' size='sm' onClick={onImport}>
        <DownloadIcon data-icon='inline-start' />
        <Trans>Import</Trans>
      </Button>
      <Button size='sm' onClick={() => setCreateOpen(true)}>
        <PlusIcon data-icon='inline-start' />
        <Trans>New automation</Trans>
      </Button>
    </PageHeader>
  )
}
