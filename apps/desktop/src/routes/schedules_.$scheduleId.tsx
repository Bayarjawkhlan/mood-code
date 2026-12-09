import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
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
import { DeleteScheduleDialog } from '@/features/schedules/components/delete-schedule-dialog'
import { ProposalCard } from '@/features/schedules/components/proposal-card'
import { ScheduleDialog } from '@/features/schedules/components/schedule-dialog'
import { ScheduleHistory } from '@/features/schedules/components/schedule-history'
import { ScheduleSummary } from '@/features/schedules/components/schedule-summary'
import { useSchedules } from '@/features/schedules/store'
import { ensureChatThread, runNow, useScheduleFiles } from '@/features/schedules/utils'
import { PageHeader } from '@/features/shell/components/page-header'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ThreadChat } from '@/features/threads/components/thread-chat'
import { ChevronRightIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'

export const Route = createFileRoute('/schedules_/$scheduleId')({
  remountDeps: ({ params }) => params.scheduleId,
  component: Page
})

function Page() {
  const { scheduleId } = Route.useParams()

  const { t } = useLingui()
  const schedule = useSchedules((state) => state.schedules.find((candidate) => candidate.id === scheduleId))
  const update = useSchedules((state) => state.update)
  const setViewingSchedule = useSchedules((state) => state.setViewingSchedule)

  const [isEditing, setIsEditing] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const files = useScheduleFiles(scheduleId)

  useEffect(() => {
    setViewingSchedule(scheduleId)
    return () => setViewingSchedule(null)
  }, [scheduleId, setViewingSchedule])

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
      <PageHeader>
        <Breadcrumb className='min-w-0 flex-1'>
          <BreadcrumbList className='flex-nowrap'>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link to='/schedules'>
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
      </PageHeader>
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
