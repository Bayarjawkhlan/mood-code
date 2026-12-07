import { Link } from '@tanstack/react-router'
import { ChevronRightIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'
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
import { SessionChat } from '@/features/sessions/components/session-chat'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'

import { useSchedules } from '../store'
import type { Schedule } from '../types'
import {
  ensureChatSession,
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

type SchedulePageProps = { scheduleId: string; trailing?: React.ReactNode }

export const SchedulePage = ({ scheduleId, trailing }: SchedulePageProps) => {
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
    ensureChatSession(scheduleId).catch((error: unknown) =>
      toast.error(`Could not open the schedule’s chat: ${String(error)}`)
    )
  }, [exists, scheduleId])

  if (!schedule) {
    return (
      <div className="flex h-full flex-col">
        {trailing ? (
          <header className="flex h-11 shrink-0 items-center justify-end border-b px-4">{trailing}</header>
        ) : null}
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Schedule not found.</div>
      </div>
    )
  }

  return (
    <div className="@container flex h-full min-w-0 flex-col">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b px-4">
        <Breadcrumb className="min-w-0 flex-1">
          <BreadcrumbList className="flex-nowrap">
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link to="/sessions/schedules">Schedules</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage className="truncate">{schedule.name}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <IconTooltip label="Edit">
          <button type="button" aria-label="Edit" onClick={() => setIsEditing(true)} className="icon-action">
            <PencilIcon />
          </button>
        </IconTooltip>
        <IconTooltip label="Delete">
          <button
            type="button"
            aria-label="Delete"
            onClick={() => setIsDeleting(true)}
            className="icon-action"
          >
            <Trash2Icon />
          </button>
        </IconTooltip>
        <Button size="sm" onClick={() => void runNow(schedule.id)}>
          <PlayIcon />
          Run now
        </Button>
        {trailing}
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            <ScheduleSummary schedule={schedule} />
            <Collapsible className="flex flex-col gap-1.5">
              <CollapsibleTrigger className="group/instructions flex items-center gap-1 self-start text-xs font-medium text-muted-foreground hover:text-foreground">
                <ChevronRightIcon className="size-3.5 transition-transform group-data-[state=open]/instructions:rotate-90" />
                Instructions
              </CollapsibleTrigger>
              <CollapsibleContent>
                <pre className="max-h-96 overflow-auto rounded-md border bg-muted/30 p-3 font-mono text-xs leading-5 whitespace-pre-wrap">
                  {files === null ? 'Loading…' : files.instructions.trim() || 'No instructions yet.'}
                </pre>
              </CollapsibleContent>
            </Collapsible>
            {files?.proposed != null ? (
              <ProposalCard scheduleId={schedule.id} current={files.instructions} proposed={files.proposed} />
            ) : null}
            <ScheduleHistory schedule={schedule} className="rounded-lg border @3xl:hidden" />
          </div>
          <div className="h-1/2 min-h-72 shrink-0 border-t">
            {schedule.chatSessionId ? (
              <SessionChat key={schedule.chatSessionId} sessionId={schedule.chatSessionId} autoFocus={false} />
            ) : null}
          </div>
        </div>
        <ScheduleHistory schedule={schedule} className="hidden w-64 shrink-0 border-l @3xl:flex" />
      </div>
      {isEditing ? <ScheduleDialog schedule={schedule} onClose={() => setIsEditing(false)} /> : null}
      <DeleteScheduleDialog schedule={schedule} open={isDeleting} onOpenChange={setIsDeleting} />
    </div>
  )
}

type ScheduleSummaryProps = { schedule: Schedule }

const ScheduleSummary = ({ schedule }: ScheduleSummaryProps) => {
  const instance = useProviders((state) =>
    state.instances.find((candidate) => candidate.id === schedule.choice.instanceId)
  )
  const models = useProviders((state) => state.catalogs[schedule.choice.instanceId]?.models)
  const update = useSchedules((state) => state.update)
  const preview = useRepeatPreview(schedule.repeat, 1)

  const access = ACCESS_OPTIONS.find((option) => option.id === schedule.choice.access)
  const nextRun = preview.times[0]
  const nextLabel = !schedule.enabled
    ? 'Paused; nothing runs until you resume it.'
    : schedule.repeat.type === 'manual'
      ? 'Runs only when you press Run now.'
      : nextRun === undefined
        ? (preview.error ?? '…')
        : `Next run: ${formatWhen(nextRun, Date.now())}`
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-muted-foreground">{schedule.description}</p>
      <label className="flex items-center gap-2 text-[13px]">
        <Switch
          checked={schedule.enabled}
          onCheckedChange={(checked) => setScheduleEnabled(schedule.id, checked)}
          aria-label="Active"
        />
        <span className={cn(!schedule.enabled && 'text-muted-foreground')}>
          {schedule.enabled ? 'Active' : 'Paused'}
        </span>
        <span className="text-muted-foreground">· {nextLabel}</span>
      </label>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
        <dt className="text-muted-foreground">Folder</dt>
        <dd className="min-w-0 truncate" title={schedule.folder ?? undefined}>
          {folderLabel(schedule.folder)}
        </dd>
        <dt className="text-muted-foreground">Repeat</dt>
        <dd>
          {repeatLabel(schedule.repeat)}
          {schedule.repeat.type === 'manual' ? null : (
            <span className="text-muted-foreground"> ({timeZoneName()})</span>
          )}
        </dd>
        <dt className="text-muted-foreground">Agent</dt>
        <dd className="min-w-0 truncate">
          {instance?.displayName ?? 'Unknown provider'}
          {instance?.enabled === false ? ' (turned off)' : ''} · {choiceLabel(schedule.choice, models)}
        </dd>
        <dt className="text-muted-foreground">Access</dt>
        <dd>{access?.label ?? schedule.choice.access}</dd>
      </dl>
      <label className="flex items-center gap-2 text-[13px]">
        <Switch
          size="sm"
          checked={schedule.suggestImprovements}
          onCheckedChange={(checked) => update(schedule.id, { suggestImprovements: checked })}
        />
        Suggest improvements after each run
      </label>
    </div>
  )
}
