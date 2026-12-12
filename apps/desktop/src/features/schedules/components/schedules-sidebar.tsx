import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ClockIcon, DownloadIcon, LayoutTemplateIcon, PlusIcon } from 'lucide-react'
import { useSchedules } from '../store'
import { ScheduleCard } from './schedule-card'

type SchedulesSidebarProps = { openScheduleId: string | null; onImport: () => void }

export const SchedulesSidebar = ({ openScheduleId, onImport }: SchedulesSidebarProps) => {
  const { t } = useLingui()
  const schedules = useSchedules((state) => state.schedules)
  const setCreateOpen = useSchedules((state) => state.setCreateOpen)

  const total = schedules.length
  const active = schedules.filter((schedule) => schedule.enabled).length

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <header className='flex min-h-14 shrink-0 items-center gap-1 border-b border-line pr-3 pl-5'>
        <div className='flex min-w-0 flex-1 flex-col'>
          <h1 className='truncate text-lg leading-6 font-semibold text-foreground'>
            <Trans>Automations</Trans>
          </h1>
          <p className='truncate font-mono text-[11.5px] text-muted-foreground'>
            <Plural value={total} one='# automation' other='# automations' />
            {' · '}
            <Plural value={active} one='# active' other='# active' />
          </p>
        </div>
        <IconTooltip label={t`Import from Claude`}>
          <button type='button' aria-label={t`Import from Claude`} onClick={onImport} className='icon-action'>
            <DownloadIcon />
          </button>
        </IconTooltip>
        <IconTooltip label={t`New automation`}>
          <button
            type='button'
            aria-label={t`New automation`}
            onClick={() => setCreateOpen(true)}
            className='icon-action'
          >
            <PlusIcon />
          </button>
        </IconTooltip>
      </header>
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
    </div>
  )
}
