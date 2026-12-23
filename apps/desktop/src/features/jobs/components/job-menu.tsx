import { Trans } from '@lingui/react/macro'
import type { ComponentType, ReactNode } from 'react'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { openThreadById } from '@/features/threads/utils'
import { useTranslate } from '@/lib/i18n'
import {
  CheckIcon,
  ClockIcon,
  CopyIcon,
  GitMergeIcon,
  KanbanIcon,
  MessageSquareIcon,
  PanelRightOpenIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon
} from 'lucide-react'
import { isWorthMerging, mainAction } from '../actions'
import { COLUMN_LABELS, JOB_COLUMNS } from '../constants'
import { approvePlan, pauseJob } from '../runner'
import { useJobs } from '../store'
import type { Job, JobView } from '../types'
import { changeWhen, copyJob, deleteJob, finishJob, moveJob, openJobEditor } from '../utils'

type ItemProps = {
  variant?: 'default' | 'destructive'
  disabled?: boolean
  onSelect?: () => void
  children?: ReactNode
}

type MenuParts = {
  Item: ComponentType<ItemProps>
  Separator: ComponentType
  Sub: ComponentType<{ children?: ReactNode }>
  SubTrigger: ComponentType<{ children?: ReactNode }>
  SubContent: ComponentType<{ children?: ReactNode }>
}

// Radix does not let a dropdown and a right-click menu share their items.
const DROPDOWN: MenuParts = {
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator,
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent
}

const CONTEXT: MenuParts = {
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator,
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent
}

type JobMenuItemsProps = { job: Job; view: JobView; menu: 'dropdown' | 'context' }

export const JobMenuItems = ({ job, view, menu }: JobMenuItemsProps) => {
  const translate = useTranslate()
  const openJob = useJobs((state) => state.openJob)

  const { Item, Separator, Sub, SubTrigger, SubContent } = menu === 'context' ? CONTEXT : DROPDOWN
  const { threadId } = job
  const main = mainAction(job, view)
  const canStart = main === null && (view.column === 'pending' || view.column === 'waiting') && !view.isOpen
  const canPause = view.isOpen && view.reason?.kind !== 'stopping'
  const canMerge = view.reason?.kind === 'handedIn' && isWorthMerging(job, view)
  const isQueued = job.phase.kind === 'queued' && !view.isOpen
  return (
    <>
      <Item onSelect={() => openJob(job.id)}>
        <PanelRightOpenIcon />
        <Trans>Open</Trans>
      </Item>
      {threadId === null || view.reason?.kind === 'threadDeleted' ? null : (
        <Item onSelect={() => openThreadById(threadId)}>
          <MessageSquareIcon />
          <Trans>Open its thread</Trans>
        </Item>
      )}
      <Item onSelect={() => openJobEditor(job.id)}>
        <PencilIcon />
        <Trans>Edit…</Trans>
      </Item>
      <Separator />
      {main ? (
        <Item onSelect={main.run}>
          {view.group !== 'toReview' ? <PlayIcon /> : canMerge ? <GitMergeIcon /> : <CheckIcon />}
          {main.label}
        </Item>
      ) : null}
      {canMerge ? (
        <Item onSelect={() => finishJob(job.id)}>
          <CheckIcon />
          <Trans>Finish without merging…</Trans>
        </Item>
      ) : null}
      {view.reason?.kind === 'planReady' ? (
        <Item onSelect={() => void approvePlan(job.id)}>
          <PlayIcon />
          <Trans>Go ahead with the plan</Trans>
        </Item>
      ) : null}
      {canStart ? (
        <Item onSelect={() => moveJob(job.id, 'implementing')}>
          <PlayIcon />
          <Trans>Start now</Trans>
        </Item>
      ) : null}
      {canPause ? (
        <Item onSelect={() => pauseJob(job.id)}>
          <PauseIcon />
          <Trans>Pause</Trans>
        </Item>
      ) : null}
      {isQueued ? (
        <Item onSelect={() => changeWhen(job.id)}>
          <ClockIcon />
          <Trans>When…</Trans>
        </Item>
      ) : null}
      <Sub>
        <SubTrigger>
          <KanbanIcon />
          <Trans>Move to</Trans>
        </SubTrigger>
        <SubContent>
          {JOB_COLUMNS.map((column) => (
            <Item key={column} disabled={column === view.column} onSelect={() => moveJob(job.id, column)}>
              {translate(COLUMN_LABELS[column])}
            </Item>
          ))}
        </SubContent>
      </Sub>
      <Item onSelect={() => copyJob(job.id)}>
        <CopyIcon />
        <Trans>Copy as a new job</Trans>
      </Item>
      <Separator />
      <Item variant='destructive' disabled={view.isOpen} onSelect={() => deleteJob(job.id)}>
        <Trash2Icon />
        <Trans>Delete job</Trans>
      </Item>
    </>
  )
}
