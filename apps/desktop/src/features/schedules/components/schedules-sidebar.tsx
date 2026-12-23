import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { BotTriggerCards } from '@/features/bots/components/bot-trigger-cards'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import { ArrowDownUpIcon, ClockIcon, LayoutTemplateIcon, PlusIcon } from 'lucide-react'
import { arrangeSchedules, groupByFolder } from '../arrange'
import { SCHEDULE_SORTS } from '../constants'
import { useSchedules } from '../store'
import type { Schedule } from '../types'
import { openNewSchedule } from '../utils'
import { ScheduleCard } from './schedule-card'

type SchedulesSidebarProps = { openScheduleId: string | null }

export const SchedulesSidebar = ({ openScheduleId }: SchedulesSidebarProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const schedules = useSchedules((state) => state.schedules)
  const nextTimes = useSchedules((state) => state.nextTimes)
  const sort = useSchedules((state) => state.sort)
  const isGrouped = useSchedules((state) => state.isGrouped)
  const openGallery = useSchedules((state) => state.openGallery)

  const [search, setSearch] = useState('')

  const handleSort = (value: string) => {
    const next = SCHEDULE_SORTS.find((item) => item.id === value)
    if (next) useSchedules.setState({ sort: next.id })
  }

  if (schedules.length === 0) {
    return (
      <div className='flex min-h-0 flex-1 flex-col'>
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
                An automation runs an agent on its own: at set times, when something happens on GitHub, on a web call or
                after another automation.
              </Trans>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className='gap-1.5'>
            <Button size='sm' onClick={() => openNewSchedule()}>
              <PlusIcon />
              <Trans>New automation</Trans>
            </Button>
            <Button size='sm' variant='ghost' onClick={() => openGallery(true)}>
              <LayoutTemplateIcon />
              <Trans>Use a template</Trans>
            </Button>
          </EmptyContent>
        </Empty>
        <BotTriggerCards />
      </div>
    )
  }

  const found = arrangeSchedules(schedules, search, sort, nextTimes)
  const list = (members: ReadonlyArray<Schedule>, label: string) => (
    <ul aria-label={label} className='flex flex-col'>
      {members.map((schedule) => (
        <ScheduleCard key={schedule.id} schedule={schedule} isOpen={schedule.id === openScheduleId} />
      ))}
    </ul>
  )
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='flex shrink-0 items-center gap-1.5 border-b border-line py-2 pr-3 pl-5'>
        <Input
          type='search'
          value={search}
          placeholder={t`Search`}
          aria-label={t`Search automations`}
          onChange={(event) => setSearch(event.target.value)}
          className='h-7 min-w-0 flex-1 md:text-[13px]'
        />
        <DropdownMenu>
          <IconTooltip label={t`Sort and group`}>
            <DropdownMenuTrigger asChild>
              <button type='button' aria-label={t`Sort and group`} className='icon-action'>
                <ArrowDownUpIcon />
              </button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align='end' className='min-w-44'>
            <DropdownMenuLabel>
              <Trans>Sort by</Trans>
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup value={sort} onValueChange={handleSort}>
              {SCHEDULE_SORTS.map((item) => (
                <DropdownMenuRadioItem key={item.id} value={item.id}>
                  {translate(item.label)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={isGrouped}
              onCheckedChange={(checked) => useSchedules.setState({ isGrouped: checked })}
            >
              <Trans>Group by project</Trans>
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto pb-2.5'>
        {found.length === 0 ? (
          <p className='px-5 py-4 text-[13px] text-muted-foreground'>
            <Trans>No automation matches.</Trans>
          </p>
        ) : isGrouped ? (
          groupByFolder(found).map((group) => {
            const label = group.name ?? t`Without a project`
            return (
              <section key={group.folder ?? ''}>
                <h2 title={group.folder ?? undefined} className='border-b border-line px-5 pt-4 pb-2 label'>
                  {label}
                </h2>
                {list(group.schedules, label)}
              </section>
            )
          })
        ) : (
          list(found, t`Automations`)
        )}
      </div>
      <BotTriggerCards />
    </div>
  )
}
