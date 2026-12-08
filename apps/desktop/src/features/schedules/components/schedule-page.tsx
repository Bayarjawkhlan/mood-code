import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Switch } from '@/components/ui/switch'
import { useProviders } from '@/features/models/store'
import { choiceLabel } from '@/features/models/utils'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ThreadChat } from '@/features/threads/components/thread-chat'
import { useNow } from '@/hooks/use-now'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'
import { PREVIEW_REFRESH_MS } from '../constants'
import { useSchedules } from '../store'
import type { Schedule } from '../types'
import {
  ensureChatThread,
  folderLabel,
  formatWhen,
  repeatLabel,
  runNow,
  setScheduleEnabled,
  timeZoneName,
  useRepeatPreview,
  useScheduleFiles
} from '../utils'
import { DeleteScheduleDialog } from './delete-schedule-dialog'
import { ProposalCard } from './proposal-card'
import { ScheduleDialog } from './schedule-dialog'
import { ScheduleHistory } from './schedule-history'

type SchedulePageProps = { scheduleId: string }

export const SchedulePage = ({ scheduleId }: SchedulePageProps) => {
  const { t } = useLingui()
  const schedule = useSchedules((state) => state.schedules.find((candidate) => candidate.id === scheduleId))
  const update = useSchedules((state) => state.update)

  const [isEditing, setIsEditing] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const files = useScheduleFiles(scheduleId)

  const unread = schedule?.unread ?? false
  useEffect(() => {
    if (unread) update(scheduleId, { unread: false })
  }, [unread, scheduleId, update])

  const exists = schedule !== undefined
  useEffect(() => {
    if (!exists) return
    ensureChatThread(scheduleId).catch((error: unknown) => {
      const detail = String(error)
      toast.error(t`Could not open the schedule’s chat: ${detail}`)
    })
  }, [exists, scheduleId, t])

  if (!schedule) {
    return (
      <div className='flex h-full items-center justify-center text-sm text-muted-foreground'>
        <Trans>Schedule not found.</Trans>
      </div>
    )
  }

  return (
    <div className='@container flex h-full min-w-0 flex-col'>
      <header className='flex h-11 shrink-0 items-center gap-2 border-b px-4'>
        <Breadcrumb className='min-w-0 flex-1'>
          <BreadcrumbList className='flex-nowrap'>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link to='/threads/schedules'>
                  <Trans>Schedules</Trans>
                </Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem className='min-w-0'>
              <BreadcrumbPage className='truncate'>{schedule.name}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <IconTooltip label={t`Edit`}>
          <button type='button' aria-label={t`Edit`} onClick={() => setIsEditing(true)} className='icon-action'>
            <PencilIcon />
          </button>
        </IconTooltip>
        <IconTooltip label={t`Delete`}>
          <button type='button' aria-label={t`Delete`} onClick={() => setIsDeleting(true)} className='icon-action'>
            <Trash2Icon />
          </button>
        </IconTooltip>
        <Button size='sm' onClick={() => void runNow(schedule.id)}>
          <PlayIcon />
          <Trans>Run now</Trans>
        </Button>
      </header>
      <div className='flex min-h-0 flex-1'>
        <div className='flex min-w-0 flex-1 flex-col'>
          <div className='flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4'>
            <ScheduleSummary schedule={schedule} />
            <Collapsible className='flex flex-col gap-1.5'>
              <CollapsibleTrigger className='group/instructions flex items-center gap-1 self-start text-xs font-medium text-muted-foreground hover:text-foreground'>
                <ChevronRightIcon className='size-3.5 transition-transform group-data-[state=open]/instructions:rotate-90' />
                <Trans>Instructions</Trans>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <pre className='max-h-96 overflow-auto rounded-md border bg-muted/30 p-3 font-mono text-xs leading-5 whitespace-pre-wrap'>
                  {files === null ? t`Loading…` : files.instructions.trim() || t`No instructions yet.`}
                </pre>
              </CollapsibleContent>
            </Collapsible>
            {files?.proposed != null ? (
              <ProposalCard scheduleId={schedule.id} current={files.instructions} proposed={files.proposed} />
            ) : null}
            <ScheduleHistory schedule={schedule} className='rounded-lg border @3xl:hidden' />
          </div>
          <div className='h-1/2 min-h-72 shrink-0 border-t'>
            {schedule.chatThreadId ? (
              <ThreadChat
                key={schedule.chatThreadId}
                threadId={schedule.chatThreadId}
                autoFocus={false}
                layout='embedded'
              />
            ) : null}
          </div>
        </div>
        <ScheduleHistory schedule={schedule} className='hidden w-64 shrink-0 border-l @3xl:flex' />
      </div>
      {isEditing ? <ScheduleDialog schedule={schedule} onClose={() => setIsEditing(false)} /> : null}
      <DeleteScheduleDialog schedule={schedule} open={isDeleting} onOpenChange={setIsDeleting} />
    </div>
  )
}

type ScheduleSummaryProps = { schedule: Schedule }

const ScheduleSummary = ({ schedule }: ScheduleSummaryProps) => {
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
