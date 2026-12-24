import { Trans } from '@lingui/react/macro'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import {
  CheckIcon,
  ClockIcon,
  CopyIcon,
  EraserIcon,
  GitMergeIcon,
  KanbanIcon,
  ListChecksIcon,
  MessageSquareIcon,
  PanelRightOpenIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
  UndoIcon
} from 'lucide-react'
import { isWorthMerging, mainAction } from '../actions'
import { COLUMN_LABELS, JOB_COLUMNS } from '../constants'
import { useJobDialogs } from '../dialogs'
import { approvePlan, pauseJob } from '../runner'
import { useJobs } from '../store'
import type { Job, JobView } from '../types'
import { changeWhen, copyJob, deleteJob, finishJob, moveJob, openJobEditor } from '../utils'
import { MENU_PARTS } from './menu-parts'
import type { MenuKind } from './menu-parts'
import { ShipItems } from './ship-menu'

type JobMenuItemsProps = { job: Job; view: JobView; menu: MenuKind }

export const JobMenuItems = ({ job, view, menu }: JobMenuItemsProps) => {
  const translate = useTranslate()
  const openJob = useJobs((state) => state.openJob)

  const { Item, Separator, Sub, SubTrigger, SubContent } = MENU_PARTS[menu]
  const { threadId } = job
  const hasThread = useWorkspace((state) => state.threads.some((thread) => thread.id === threadId))
  const { setAsk, togglePicked } = useJobDialogs.getState()
  const isPicked = useJobDialogs((state) => state.picked.has(job.id))
  const main = mainAction(job, view)
  const canStart = main === null && (view.column === 'pending' || view.column === 'waiting') && !view.isOpen
  const canPause = view.isOpen && view.reason?.kind !== 'stopping'
  const canMerge = view.reason?.kind === 'handedIn' && isWorthMerging(job, view)
  const isQueued = job.phase.kind === 'queued' && !view.isOpen
  const isOver = view.group === 'toReview' && !view.isOpen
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
      {isOver && hasThread ? (
        <>
          <Item onSelect={() => setAsk({ kind: 'reopen', jobId: job.id })}>
            <UndoIcon />
            <Trans>Ask for changes…</Trans>
          </Item>
          <Separator />
          <ShipItems job={job} menu={menu} />
          <Separator />
        </>
      ) : null}
      {view.column === 'pending' ? (
        <>
          <Item onSelect={() => moveJob(job.id, 'waiting')}>
            <ClockIcon />
            <Trans>Queue it…</Trans>
          </Item>
          <Item onSelect={() => togglePicked(job.id)}>
            <ListChecksIcon />
            {isPicked ? <Trans>Take out of the selection</Trans> : <Trans>Select, to start several</Trans>}
          </Item>
        </>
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
      {isOver && hasThread && job.work !== null ? (
        <Item variant='destructive' onSelect={() => setAsk({ kind: 'throwAway', jobId: job.id })}>
          <EraserIcon />
          <Trans>Throw away its work…</Trans>
        </Item>
      ) : null}
      <Item variant='destructive' disabled={view.isOpen} onSelect={() => deleteJob(job.id)}>
        <Trash2Icon />
        {job.report ? <Trans>Delete job…</Trans> : <Trans>Delete job</Trans>}
      </Item>
    </>
  )
}
