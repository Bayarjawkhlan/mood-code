import { Trans, useLingui } from '@lingui/react/macro'
import { Switch } from '@/components/ui/switch'
import { useProviders } from '@/features/models/store'
import { choiceLabel } from '@/features/models/utils'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { PREVIEW_REFRESH_MS } from '../constants'
import { useSchedules } from '../store'
import type { Schedule } from '../types'
import { folderLabel, formatWhen, repeatLabel, setScheduleEnabled, timeZoneName, useRepeatPreview } from '../utils'

type ScheduleSummaryProps = { schedule: Schedule }

export const ScheduleSummary = ({ schedule }: ScheduleSummaryProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()

  const instance = useProviders((state) =>
    state.instances.find((candidate) => candidate.id === schedule.choice.instanceId)
  )
  const models = useProviders((state) => state.catalogs[schedule.choice.instanceId]?.models)
  const update = useSchedules((state) => state.update)
  const preview = useRepeatPreview(schedule.repeat, 1)
  const now = useNow(PREVIEW_REFRESH_MS)

  const access = ACCESS_OPTIONS.find((option) => option.id === schedule.choice.access)
  const nextRun = preview.times[0]
  const when = nextRun === undefined ? '' : formatWhen(nextRun, now)
  const nextLabel = !schedule.enabled
    ? t`Paused; nothing runs until you resume it.`
    : schedule.repeat.type === 'manual'
      ? t`Runs only when you press Run now.`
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
  return (
    <div className='flex flex-col gap-3'>
      <p className='text-[13px] text-muted-foreground'>{schedule.description}</p>
      <label className='flex items-center gap-2 text-[13px]'>
        <Switch
          checked={schedule.enabled}
          onCheckedChange={(checked) => setScheduleEnabled(schedule.id, checked)}
          aria-label={t`Active`}
        />
        <span className={cn(!schedule.enabled && 'text-muted-foreground')}>
          {schedule.enabled ? <Trans>Active</Trans> : <Trans>Paused</Trans>}
        </span>
        <span className='text-muted-foreground'>· {nextLabel}</span>
      </label>
      <dl className='grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]'>
        <dt className='text-muted-foreground'>
          <Trans>Folder</Trans>
        </dt>
        <dd className='min-w-0 truncate' title={schedule.folder ?? undefined}>
          {folderLabel(schedule.folder)}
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
