import { plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/features/shell/components/page-header'
import { formatCost } from '@/features/threads/tool-runs'
import { formatDuration } from '@/features/workspace/utils'
import { useNow } from '@/hooks/use-now'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ArrowLeftIcon } from 'lucide-react'
import { HISTORY_DAYS, HISTORY_PAGE, OUTCOME_FILTERS, PREVIEW_REFRESH_MS, STATS_DAYS } from '../constants'
import { historyEntries, statsOf } from '../stats'
import type { RunStats } from '../stats'
import { useSchedules } from '../store'
import type { OutcomeFilter } from '../types'
import { HistoryHead, HistoryRow } from './history-row'
import { OptionSelect } from './option-select'

const ANY_TIME = 'any'

export const HistoryPage = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const schedules = useSchedules((state) => state.schedules)
  const openHistory = useSchedules((state) => state.openHistory)
  const showRun = useSchedules((state) => state.showRun)
  const now = useNow(PREVIEW_REFRESH_MS)

  const [scheduleId, setScheduleId] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<OutcomeFilter>('all')
  const [days, setDays] = useState<number | null>(null)
  const [shown, setShown] = useState(HISTORY_PAGE)

  const entries = historyEntries(schedules, { scheduleId, outcome, days }, now)
  const all = statsOf(
    schedules.flatMap((schedule) => schedule.history),
    now
  )
  return (
    <div className='flex h-full min-w-0 flex-col bg-background'>
      <PageHeader>
        <button
          type='button'
          aria-label={t`Back to the automations`}
          onClick={() => openHistory(false)}
          className='icon-action'
        >
          <ArrowLeftIcon />
        </button>
        <h1 className='min-w-0 flex-1 truncate text-lg leading-6 font-semibold text-foreground'>
          <Trans>History</Trans>
        </h1>
        <OptionSelect
          label={t`Result`}
          value={outcome}
          options={OUTCOME_FILTERS.map((filter) => ({ value: filter.id, label: translate(filter.label) }))}
          onChange={setOutcome}
          className='w-44'
        />
        <OptionSelect
          label={t`Time`}
          value={days === null ? ANY_TIME : String(days)}
          options={[
            { value: ANY_TIME, label: t`Any time` },
            ...HISTORY_DAYS.map((count) => ({
              value: String(count),
              label: plural(count, { one: 'Last # day', other: 'Last # days' })
            }))
          ]}
          onChange={(value) => setDays(value === ANY_TIME ? null : Number(value))}
          className='w-36'
        />
      </PageHeader>
      <div className='@container/history flex min-h-0 flex-1'>
        <nav
          aria-label={t`Automations`}
          className='w-52 shrink-0 overflow-y-auto border-r border-line @4xl/history:w-72'
        >
          <p className='px-5 pt-4 pb-2 label'>
            <Plural value={STATS_DAYS} one='Last # day' other='Last # days' />
          </p>
          <ul>
            <StatsRow
              name={t`All automations`}
              stats={all}
              isChosen={scheduleId === null}
              onChoose={() => setScheduleId(null)}
            />
            {schedules.map((schedule) => (
              <StatsRow
                key={schedule.id}
                name={schedule.name}
                stats={statsOf(schedule.history, now)}
                isChosen={scheduleId === schedule.id}
                onChoose={() => setScheduleId(schedule.id)}
              />
            ))}
          </ul>
        </nav>
        <div className='@container min-w-0 flex-1 overflow-y-auto pt-3'>
          {entries.length === 0 ? (
            <p className='px-7 py-3 text-[13px] text-muted-foreground'>
              <Trans>No runs match.</Trans>
            </p>
          ) : (
            <>
              <HistoryHead hasName={scheduleId === null} />
              <ol aria-label={t`History`} className='flex flex-col'>
                {entries.slice(0, shown).map(({ schedule, run }) => (
                  <HistoryRow
                    key={run.id}
                    scheduleId={schedule.id}
                    name={scheduleId === null ? schedule.name : null}
                    run={run}
                    now={now}
                    isOpen={false}
                    onOpen={() => showRun(schedule.id, run.id)}
                  />
                ))}
              </ol>
              {entries.length > shown ? (
                <Button
                  variant='ghost'
                  size='sm'
                  className='mx-7 my-3'
                  onClick={() => setShown((count) => count + HISTORY_PAGE)}
                >
                  <Trans>Show more</Trans>
                </Button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

type StatsRowProps = { name: string; stats: RunStats; isChosen: boolean; onChoose: () => void }

const StatsRow = ({ name, stats, isChosen, onChoose }: StatsRowProps) => {
  const { successRate, averageMs, averageCost } = stats

  return (
    <li className='border-t border-line last:border-b'>
      <button
        type='button'
        aria-current={isChosen ? 'true' : undefined}
        onClick={onChoose}
        className={cn(
          'flex w-full flex-col gap-0.5 px-5 py-2.5 text-left hover:bg-raise focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
          isChosen && 'bg-raise'
        )}
      >
        <span className='w-full truncate text-[13.5px] text-foreground'>{name}</span>
        <span className='font-mono text-[11.5px] text-muted-foreground tabular-nums'>
          {successRate === null ? (
            <Trans>No finished runs</Trans>
          ) : (
            <>
              <span className={successRate < 80 ? 'text-warn' : 'text-fg2'}>
                <Trans>{successRate}% succeeded</Trans>
              </span>
              {averageMs === null ? null : ` · ${formatDuration(averageMs)}`}
              {averageCost === null ? null : ` · ${formatCost(averageCost)}`}
            </>
          )}
        </span>
      </button>
    </li>
  )
}
