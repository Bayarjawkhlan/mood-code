import { plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { AccessNotches } from '@/components/access-notches'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useEnvironments } from '@/features/environments/store'
import { useProviders } from '@/features/models/store'
import { choiceLabel } from '@/features/models/utils'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { formatCost } from '@/features/threads/tool-runs'
import { formatDuration } from '@/features/workspace/utils'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { LaptopIcon, PencilIcon, ServerIcon, TriangleAlertIcon } from 'lucide-react'
import { PREVIEW_REFRESH_MS, RECENT_RUNS_DETAIL, STATS_DAYS } from '../constants'
import { isCompleted } from '../engine'
import { durationLabel, filterLabel, formatWhen, runRing, timeZoneName, whenLabel } from '../labels'
import { runEnvironment } from '../runs'
import { statsOf } from '../stats'
import { useSchedules } from '../store'
import { scheduleSentence } from '../summary'
import type { Schedule } from '../types'
import { useAgentName, useScheduleFiles } from '../utils'
import { FolderChip } from './folder-chip'
import { InstructionsView } from './instructions-view'
import { ProposalCard } from './proposal-card'
import { WebCallFields } from './web-call-fields'

type ScheduleDetailProps = { schedule: Schedule; onEdit: () => void }

export const ScheduleDetail = ({ schedule, onEdit }: ScheduleDetailProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()

  const schedules = useSchedules((state) => state.schedules)
  const isAllPaused = useSchedules((state) => state.isAllPaused)
  const nextRun = useSchedules((state) => state.nextTimes[schedule.id])
  const update = useSchedules((state) => state.update)
  const agent = useAgentName(schedule.choice.instanceId)
  const isAgentOff = useProviders(
    (state) => state.instances.find(({ id }) => id === schedule.choice.instanceId)?.enabled === false
  )
  const models = useProviders((state) => state.catalogs[schedule.choice.instanceId]?.models)
  const environments = useEnvironments((state) => state.environments)
  const now = useNow(PREVIEW_REFRESH_MS)
  const files = useScheduleFiles(schedule.id)

  const access = ACCESS_OPTIONS.find((option) => option.id === schedule.choice.access)
  const isDone = isCompleted(schedule.triggers)
  const isWaiting = schedule.triggers.some(({ when }) => ['github', 'webCall', 'after'].includes(when.type))
  const when = nextRun === undefined ? '' : formatWhen(nextRun, now)
  const nextLabel = isDone
    ? t`Completed; its time has passed.`
    : isAllPaused || !schedule.enabled
      ? t`Paused; nothing runs until you resume it.`
      : schedule.triggers.length === 0
        ? t`Manual; runs only when you press Run now.`
        : nextRun !== undefined
          ? `${when.charAt(0).toLocaleUpperCase()}${when.slice(1)}`
          : isWaiting
            ? t`When something starts it`
            : '…'
  const zone = timeZoneName()
  const environment = runEnvironment(schedule, environments)
  const isEnvironmentGone = schedule.runsOn !== null && environment === null
  const recent = schedule.history.slice(0, RECENT_RUNS_DETAIL)
  const runCount = recent.length
  const { successRate, averageMs, averageCost } = statsOf(schedule.history, now)
  const { check, timeLimitMinutes, retries } = schedule
  const limit = timeLimitMinutes === null ? null : durationLabel(timeLimitMinutes * 60)
  const extras = [
    limit === null ? null : t`stops after ${limit}`,
    retries === 0 ? null : plural(retries, { one: 'tries # more time', other: 'tries # more times' }),
    schedule.overlap === 'wait' ? t`waits for the run before it` : null,
    schedule.overlap === 'parallel' ? t`runs side by side` : null,
    schedule.session === 'continue' ? t`continues one thread` : null
  ].filter((part) => part !== null)
  return (
    <div className='flex flex-col gap-6 px-7 py-6'>
      {schedule.problem ? (
        <p role='alert' className='flex items-start gap-2 text-[13px] text-bad'>
          <TriangleAlertIcon aria-hidden className='mt-0.5 size-3.5 shrink-0' />
          {schedule.problem}
        </p>
      ) : null}
      <p className='text-[15px] leading-relaxed wrap-anywhere text-foreground'>
        {scheduleSentence(schedule, agent, schedules)}
      </p>
      <div className='flex flex-wrap gap-x-12 gap-y-4'>
        <div className='flex flex-col gap-1'>
          <span className='label'>
            <Trans>Next run</Trans>
          </span>
          <span className='text-[14px] font-medium text-foreground'>{nextLabel}</span>
        </div>
        {recent.length > 0 ? (
          <div className='flex flex-col gap-1'>
            <span className='label'>
              <Plural value={runCount} one='Last run' other='Last # runs' />
            </span>
            <span className='flex h-[22px] items-center gap-1'>
              {recent.map((run) => (
                <StatusRing key={run.id} state={runRing(run, false)} className='size-3.5' />
              ))}
            </span>
          </div>
        ) : null}
        {successRate === null ? null : (
          <div className='flex flex-col gap-1'>
            <span className='label'>
              <Plural value={STATS_DAYS} one='Last # day' other='Last # days' />
            </span>
            <span className='flex h-[22px] items-center font-mono text-[12px] text-fg2 tabular-nums'>
              <Trans>{successRate}% succeeded</Trans>
              {averageMs === null ? null : ` · ${formatDuration(averageMs)}`}
              {averageCost === null ? null : ` · ${formatCost(averageCost)}`}
            </span>
          </div>
        )}
      </div>
      {schedule.description ? <p className='text-[13.5px] wrap-anywhere text-fg2'>{schedule.description}</p> : null}
      <dl className='grid grid-cols-[132px_minmax(0,1fr)] items-start gap-x-4 gap-y-2.5 text-[13px]'>
        <Fact label={t`Starts`}>
          {schedule.triggers.length === 0 ? (
            <Trans>Only by hand</Trans>
          ) : (
            <ul className='flex flex-col gap-1.5'>
              {schedule.triggers.map((trigger) => (
                <li key={trigger.id} className='flex flex-col gap-1'>
                  <span>
                    {whenLabel(trigger.when, schedules)}
                    {trigger.when.type === 'schedule' ? <span className='text-muted-foreground'> ({zone})</span> : null}
                  </span>
                  {trigger.when.type === 'github' && trigger.when.filters.length > 0 ? (
                    <span className='text-[12px] text-muted-foreground'>
                      {trigger.when.filters.map(filterLabel).join(', ')}
                    </span>
                  ) : null}
                  {trigger.when.type === 'webCall' ? (
                    <div className='mt-1 max-w-xl rounded-[3px] border border-line p-3'>
                      <WebCallFields scheduleId={schedule.id} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Fact>
        <Fact label={t`Folder`}>
          <span className='flex min-w-0 flex-wrap items-center gap-2'>
            <FolderChip folder={schedule.folder} />
            {schedule.folder === null || environment ? null : (
              <span className='text-fg2'>
                {schedule.workspace === 'worktree' ? (
                  <Trans>a new worktree per run</Trans>
                ) : (
                  <Trans>the project’s own folder</Trans>
                )}
              </span>
            )}
          </span>
        </Fact>
        {schedule.runsOn === null ? null : (
          <Fact label={t`Run on`}>
            <span className='flex min-w-0 items-center gap-1.5'>
              {environment ? (
                <ServerIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
              ) : (
                <LaptopIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
              )}
              <span className='truncate'>{environment?.name ?? t`This Mac`}</span>
              {isEnvironmentGone ? (
                <span className='flex items-center gap-1 text-xs text-warn'>
                  <TriangleAlertIcon aria-hidden className='size-3' />
                  <Trans>Its environment was removed</Trans>
                </span>
              ) : null}
            </span>
          </Fact>
        )}
        {check === null ? null : (
          <Fact label={t`Check first`}>
            <code className='font-mono text-[12px] break-all'>{check.command}</code>
          </Fact>
        )}
        <Fact label={t`Agent`}>
          {isAgentOff ? <Trans>{agent} (turned off)</Trans> : agent} · {choiceLabel(schedule.choice, models)}
        </Fact>
        <Fact label={t`Access`}>
          <span className='flex items-center gap-2'>
            <AccessNotches
              level={Math.max(
                0,
                ACCESS_OPTIONS.findIndex((option) => option.id === schedule.choice.access)
              )}
            />
            {access ? translate(access.label) : schedule.choice.access}
          </span>
        </Fact>
        <Fact label={t`If it asks`}>
          {schedule.ifAsked === 'refuse' ? <Trans>Refuse after 10 minutes</Trans> : <Trans>Wait for me</Trans>}
        </Fact>
        {extras.length === 0 ? null : <Fact label={t`Each run`}>{extras.join(', ')}</Fact>}
      </dl>
      {files?.proposed != null ? (
        <ProposalCard scheduleId={schedule.id} current={files.instructions} proposed={files.proposed} />
      ) : null}
      <section aria-label={t`Instructions`} className='flex flex-col gap-2'>
        <div className='flex items-center gap-3'>
          <h2 className='label'>
            <Trans>Instructions</Trans>
          </h2>
          <span aria-hidden className='h-px flex-1 bg-line' />
          <Button size='xs' variant='ghost' onClick={onEdit}>
            <PencilIcon />
            <Trans>Edit</Trans>
          </Button>
        </div>
        <div className='py-1'>
          {files === null ? (
            <p className='text-[13px] text-muted-foreground'>
              <Trans>Loading…</Trans>
            </p>
          ) : files.instructions.trim() ? (
            <InstructionsView text={files.instructions} />
          ) : (
            <p className='text-[13px] text-muted-foreground'>
              <Trans>No instructions yet.</Trans>
            </p>
          )}
        </div>
      </section>
      <label className='flex items-center gap-2 text-[13px]'>
        <Switch
          size='sm'
          checked={schedule.suggestImprovements}
          onCheckedChange={(checked) => update(schedule.id, { suggestImprovements: checked })}
        />
        <Trans>Suggest improvements after each run</Trans>
      </label>
    </div>
  )
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <>
    <dt className='text-muted-foreground'>{label}</dt>
    <dd className='min-w-0'>{children}</dd>
  </>
)
