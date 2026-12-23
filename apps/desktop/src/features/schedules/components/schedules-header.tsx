import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { PageHeader } from '@/features/shell/components/page-header'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useNow } from '@/hooks/use-now'
import { formatClock, useDateFormat } from '@/lib/dates'
import {
  EllipsisIcon,
  FileDownIcon,
  FileUpIcon,
  HistoryIcon,
  LayoutTemplateIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon
} from 'lucide-react'
import { MAX_SCHEDULES, PREVIEW_REFRESH_MS, RUNS_PER_HOUR } from '../constants'
import { formatWhen } from '../labels'
import { useNextTimes } from '../next-times'
import { hourlyLimitUntil } from '../runs'
import { useSchedules } from '../store'
import { exportSchedules, importSchedules, openNewSchedule, setAllPaused } from '../utils'

export const SchedulesHeader = ({ onImportTasks }: { onImportTasks: () => void }) => {
  const { t } = useLingui()
  const schedules = useSchedules((state) => state.schedules)
  const isAllPaused = useSchedules((state) => state.isAllPaused)
  const openGallery = useSchedules((state) => state.openGallery)
  const openHistory = useSchedules((state) => state.openHistory)
  const nextTimes = useNextTimes()
  const now = useNow(PREVIEW_REFRESH_MS)
  useDateFormat()

  const total = schedules.length
  const active = isAllPaused ? 0 : schedules.filter((schedule) => schedule.enabled).length
  const upcoming = Object.values(nextTimes)
  const when = upcoming.length === 0 ? null : formatWhen(Math.min(...upcoming), now)
  const limitUntil = hourlyLimitUntil()
  const limitTime = limitUntil === null ? null : formatClock(limitUntil)
  return (
    <>
      <PageHeader>
        <div className='flex min-w-0 flex-1 flex-col'>
          <h1 className='text-lg leading-6 font-semibold text-foreground'>
            <Trans>Automations</Trans>
          </h1>
          <p className='truncate font-mono text-[11.5px] text-muted-foreground'>
            <Plural value={total} one='# automation' other='# automations' />
            {' · '}
            {isAllPaused ? <Trans>all paused</Trans> : <Plural value={active} one='# active' other='# active' />}
            {when === null ? null : (
              <>
                {' · '}
                <Trans>next run {when}</Trans>
              </>
            )}
          </p>
        </div>
        <DropdownMenu>
          <IconTooltip label={t`More`}>
            <DropdownMenuTrigger asChild>
              <button type='button' aria-label={t`More`} className='icon-action'>
                <EllipsisIcon />
              </button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align='end' className='min-w-56'>
            <DropdownMenuItem disabled={total === 0} onSelect={() => setAllPaused(!isAllPaused)}>
              {isAllPaused ? <PlayIcon /> : <PauseIcon />}
              {isAllPaused ? <Trans>Resume all</Trans> : <Trans>Pause all</Trans>}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void importSchedules()}>
              <FileDownIcon />
              <Trans>Import from a file…</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onImportTasks}>
              <FileDownIcon />
              <Trans>Import from Claude desktop…</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={total === 0} onSelect={() => void exportSchedules(schedules)}>
              <FileUpIcon />
              <Trans>Export all…</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant='outline' size='sm' onClick={() => openHistory(true)}>
          <HistoryIcon data-icon='inline-start' />
          <Trans>History</Trans>
        </Button>
        <Button variant='outline' size='sm' onClick={() => openGallery(true)}>
          <LayoutTemplateIcon data-icon='inline-start' />
          <Trans>Templates</Trans>
        </Button>
        <Button size='sm' disabled={total >= MAX_SCHEDULES} onClick={() => openNewSchedule()}>
          <PlusIcon data-icon='inline-start' />
          <Trans>New automation</Trans>
        </Button>
      </PageHeader>
      {limitTime === null ? null : (
        <Notice>
          <Trans>
            {RUNS_PER_HOUR} runs started in the last hour, which is the limit. New ones wait until {limitTime}.
          </Trans>
        </Notice>
      )}
      {total < MAX_SCHEDULES ? null : (
        <Notice>
          <Trans>There are {MAX_SCHEDULES} automations, which is the limit. Delete one to make another.</Trans>
        </Notice>
      )}
      {isAllPaused ? (
        <Notice>
          <Trans>Everything is paused. Nothing starts on its own until you resume.</Trans>
          <button type='button' onClick={() => setAllPaused(false)} className='underline focus-ring'>
            <Trans>Resume all</Trans>
          </button>
        </Notice>
      ) : null}
    </>
  )
}

const Notice = ({ children }: { children: ReactNode }) => (
  <p
    role='status'
    className='flex shrink-0 gap-2 border-b border-line bg-warn/8 px-7 py-2 text-[12.5px] text-foreground'
  >
    {children}
  </p>
)
