import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useEnvironments } from '@/features/environments/store'
import { useProviders } from '@/features/models/store'
import { choiceLabel } from '@/features/models/utils'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { LaptopIcon, PencilIcon, ServerIcon, TriangleAlertIcon } from 'lucide-react'
import { PREVIEW_REFRESH_MS } from '../constants'
import { useSchedules } from '../store'
import type { Schedule } from '../types'
import { formatWhen, repeatLabel, runEnvironment, timeZoneName, useRepeatPreview, useScheduleFiles } from '../utils'
import { FolderChip } from './folder-chip'
import { InstructionsView } from './instructions-view'
import { ProposalCard } from './proposal-card'

type ScheduleDetailProps = { schedule: Schedule; onEdit: () => void }

export const ScheduleDetail = ({ schedule, onEdit }: ScheduleDetailProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()

  const instance = useProviders((state) =>
    state.instances.find((candidate) => candidate.id === schedule.choice.instanceId)
  )
  const models = useProviders((state) => state.catalogs[schedule.choice.instanceId]?.models)
  const environments = useEnvironments((state) => state.environments)
  const update = useSchedules((state) => state.update)
  const preview = useRepeatPreview(schedule.repeat, 1)
  const now = useNow(PREVIEW_REFRESH_MS)
  const files = useScheduleFiles(schedule.id)

  const access = ACCESS_OPTIONS.find((option) => option.id === schedule.choice.access)
  const nextRun = preview.times[0]
  const when = nextRun === undefined ? '' : formatWhen(nextRun, now)
  const nextLabel = !schedule.enabled
    ? t`Paused; nothing runs until you resume it.`
    : schedule.repeat.type === 'manual'
      ? t`Manual; runs only when you press Run now.`
      : nextRun === undefined
        ? (preview.error ?? '…')
        : t`Next run: ${when}`
  const zone = timeZoneName()
  const displayName = instance?.displayName ?? ''
  const agentName = !instance
    ? t`Unknown provider`
    : instance.enabled === false
      ? t`${displayName} (turned off)`
      : displayName
  const environment = runEnvironment(schedule, environments)
  const isEnvironmentGone = schedule.runsOn !== null && environment === null
  return (
    <div className='flex flex-col gap-4 p-4'>
      <div className='flex flex-col gap-1'>
        <p className='text-[13px]'>{schedule.description}</p>
        <p className='text-[13px] text-muted-foreground'>{nextLabel}</p>
      </div>
      <dl className='grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-[13px]'>
        <dt className='text-muted-foreground'>
          <Trans>Folder</Trans>
        </dt>
        <dd className='min-w-0'>
          <FolderChip folder={schedule.folder} />
        </dd>
        <dt className='text-muted-foreground'>
          <Trans>Run on</Trans>
        </dt>
        <dd className='flex min-w-0 items-center gap-1.5'>
          {environment ? (
            <ServerIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
          ) : (
            <LaptopIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
          )}
          <span className='truncate'>{environment?.name ?? t`This Mac`}</span>
          {isEnvironmentGone ? (
            <span className='flex items-center gap-1 text-xs text-amber-500'>
              <TriangleAlertIcon aria-hidden className='size-3' />
              <Trans>Its environment was removed</Trans>
            </span>
          ) : null}
        </dd>
        <dt className='text-muted-foreground'>
          <Trans>Repeat</Trans>
        </dt>
        <dd>
          {repeatLabel(schedule.repeat)}
          {schedule.repeat.type === 'manual' ? null : <span className='text-muted-foreground'> ({zone})</span>}
        </dd>
        <dt className='text-muted-foreground'>
          <Trans>Agent</Trans>
        </dt>
        <dd className='min-w-0 truncate'>
          {agentName} · {choiceLabel(schedule.choice, models)}
        </dd>
        <dt className='text-muted-foreground'>
          <Trans>Access</Trans>
        </dt>
        <dd>{access ? translate(access.label) : schedule.choice.access}</dd>
      </dl>
      <section aria-label={t`Instructions`} className='flex flex-col gap-2'>
        <div className='flex items-center gap-2'>
          <h2 className='flex-1 text-xs font-medium text-muted-foreground'>
            <Trans>Instructions</Trans>
          </h2>
          <Button size='xs' variant='ghost' onClick={onEdit}>
            <PencilIcon />
            <Trans>Edit instructions</Trans>
          </Button>
        </div>
        <div className='rounded-lg border bg-muted/20 px-3 py-2'>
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
      {files?.proposed != null ? (
        <ProposalCard scheduleId={schedule.id} current={files.instructions} proposed={files.proposed} />
      ) : null}
    </div>
  )
}
