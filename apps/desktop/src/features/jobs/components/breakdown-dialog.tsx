import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { toast } from 'sonner'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { EditorField } from '@/features/schedules/components/editor-layout'
import { openThreadById, projectThreadChoice } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectId } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, ChevronRightIcon, MinusIcon, PlusIcon } from 'lucide-react'
import { dropBreakdown, newPlannedJob, startBreakdown } from '../breakdown'
import { MAX_TITLE_CHARS, MAX_WAVE } from '../constants'
import { useJobDialogs } from '../dialogs'
import { reviewersFor } from '../helpers'
import { useJobs } from '../store'
import type { Breakdown, PlannedJob } from '../types'
import { addPlannedJobs, defaultProjectId } from '../utils'
import { ProjectSelect } from './project-select'
import { ReaderSelect } from './reader-select'

export const BreakdownDialog = () => {
  const breakingDown = useJobDialogs((state) => state.breakingDown)
  const setBreakingDown = useJobDialogs((state) => state.setBreakingDown)
  const breakdown = useJobs((state) => state.breakdown)

  // What an earlier run was asked for, so starting over does not mean typing it again.
  const [lastGoal, setLastGoal] = useState('')

  const given = breakingDown?.goal ?? ''
  const startOver = () => {
    setLastGoal(breakdown?.goal ?? '')
    dropBreakdown()
  }

  return (
    <Dialog open={breakingDown !== null} onOpenChange={(open) => (open ? null : setBreakingDown(null))}>
      <DialogContent className='flex max-h-[86vh] flex-col gap-0 p-0 sm:max-w-2xl'>
        <DialogHeader className='shrink-0 border-b border-line px-5 py-3.5'>
          <DialogTitle>
            <Trans>Break down into jobs</Trans>
          </DialogTitle>
          <DialogDescription className='text-[12.5px]'>
            <Trans>
              An agent reads the project and writes a list of jobs. It cannot change a file, and nothing is on the board
              before you add it.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        {breakdown === null ? (
          <GoalForm goal={given === '' ? lastGoal : given} />
        ) : breakdown.jobs === null ? (
          <Waiting breakdown={breakdown} onStartOver={startOver} />
        ) : (
          <Draft breakdown={breakdown} jobs={breakdown.jobs} onStartOver={startOver} />
        )}
      </DialogContent>
    </Dialog>
  )
}

const GoalForm = ({ goal: givenGoal }: { goal: string }) => {
  const { t } = useLingui()
  const instances = useProviders((state) => state.instances)
  const statuses = useProviders((state) => state.statuses)

  const [goal, setGoal] = useState(givenGoal)
  const [projectId, setProjectId] = useState<ProjectId | null>(() => defaultProjectId())
  const [picked, setPicked] = useState<ModelChoice | null>(null)
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === projectId) ?? null)

  const usual = reviewersFor(
    { builderId: null, preferred: projectThreadChoice(project, 0) },
    { instances, statuses }
  )[0]
  const choice = picked ?? usual ?? null
  const canStart = goal.trim() !== '' && projectId !== null && choice !== null

  const handleStart = () => {
    if (canStart) void startBreakdown({ goal: goal.trim(), projectId, choice })
  }

  return (
    <>
      <div className='flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4'>
        <EditorField label={t`Goal, or a list you have`} htmlFor='breakdown-goal'>
          <Textarea
            id='breakdown-goal'
            autoFocus
            value={goal}
            placeholder={t`Let people sign in with a passkey, on the web and in the phone app.`}
            onChange={(event) => setGoal(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !event.metaKey) return
              event.preventDefault()
              handleStart()
            }}
            className='max-h-[40vh] min-h-36 text-[13px]'
          />
        </EditorField>
        <div className='flex flex-wrap gap-x-4 gap-y-3'>
          <EditorField label={t`Project`}>
            <ProjectSelect
              value={projectId}
              onChange={setProjectId}
              trigger={
                <Button variant='outline' size='sm' className='w-fit'>
                  <ProjectAvatar project={project} size='sm' />
                  {project?.name ?? t`Pick a project`}
                  <ChevronDownIcon data-icon='inline-end' />
                </Button>
              }
            />
          </EditorField>
          <EditorField label={t`Agent`} htmlFor='breakdown-agent'>
            <ReaderSelect id='breakdown-agent' value={choice} onChange={setPicked} />
          </EditorField>
        </div>
        {choice === null ? (
          <p className='text-[12.5px] text-warn'>
            <Trans>
              This needs Claude Code, Codex or Ollama, set up and signed in. No other agent can be kept from writing.
            </Trans>
          </p>
        ) : null}
      </div>
      <DialogFooter className='mx-0 mb-0 shrink-0 border-t border-line px-5 py-3'>
        <Button disabled={!canStart} onClick={handleStart}>
          <Trans>Write the list</Trans>
        </Button>
      </DialogFooter>
    </>
  )
}

type StateProps = { breakdown: Breakdown; onStartOver: () => void }

const Waiting = ({ breakdown, onStartOver }: StateProps) => {
  const setBreakingDown = useJobDialogs((state) => state.setBreakingDown)

  const { goal, problem, threadId, projectId } = breakdown
  const hasThread = useWorkspace((state) => state.threads.some((thread) => thread.id === threadId))
  const choice = useWorkspace((state) => state.threads.find((thread) => thread.id === threadId)?.choice)
  const isOver = problem !== null

  const handleOpenThread = () => {
    if (threadId === null) return
    setBreakingDown(null)
    openThreadById(threadId)
  }

  return (
    <>
      <div className='flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4 text-[13px]'>
        <p className='max-h-40 overflow-y-auto border-l border-line2 pl-3 wrap-anywhere whitespace-pre-wrap text-fg2'>
          {goal}
        </p>
        <div role='status' className='flex items-start gap-2'>
          {isOver ? null : <StatusRing state='working' className='mt-1 size-3' />}
          <p className={cn('min-w-0 flex-1 wrap-anywhere', isOver ? 'text-warn' : 'text-foreground')}>
            {problem === null ? (
              <Trans>
                The agent reads the project. You can close this and go on: a message comes when the list is there.
              </Trans>
            ) : problem === '' ? (
              <Trans>Mood Code was closed before the list was there.</Trans>
            ) : (
              <Trans>No list came back: {problem}</Trans>
            )}
          </p>
        </div>
      </div>
      <DialogFooter className='mx-0 mb-0 shrink-0 flex-wrap border-t border-line px-5 py-3'>
        {hasThread ? (
          <Button variant='ghost' onClick={handleOpenThread} className='sm:mr-auto'>
            <Trans>Open its thread</Trans>
          </Button>
        ) : null}
        <Button variant='outline' onClick={onStartOver}>
          {isOver ? <Trans>Change the goal</Trans> : <Trans>Stop</Trans>}
        </Button>
        {isOver && choice ? (
          <Button autoFocus onClick={() => void startBreakdown({ goal, projectId, choice })}>
            <Trans>Try again</Trans>
          </Button>
        ) : null}
      </DialogFooter>
    </>
  )
}

const Draft = ({ breakdown, jobs, onStartOver }: StateProps & { jobs: ReadonlyArray<PlannedJob> }) => {
  const setBreakingDown = useJobDialogs((state) => state.setBreakingDown)
  const changeBreakdown = useJobs((state) => state.changeBreakdown)

  const { note, projectId } = breakdown
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === projectId) ?? null)

  const setJobs = (change: (jobs: ReadonlyArray<PlannedJob>) => Array<PlannedJob>) =>
    changeBreakdown((current) => ({ ...current, jobs: change(current.jobs ?? []) }))

  const changeJob = (next: PlannedJob) => setJobs((all) => all.map((job) => (job.id === next.id ? next : job)))

  const handleAdd = (isQueued: boolean) => {
    const count = addPlannedJobs({ isQueued })
    if (count === 0) return
    setBreakingDown(null)
    toast(
      isQueued ? (
        <Plural value={count} one='# job added to the queue' other='# jobs added to the queue' />
      ) : (
        <Plural value={count} one='# job added to Pending' other='# jobs added to Pending' />
      )
    )
  }

  const sorted = jobs.toSorted((a, b) => a.wave - b.wave)
  const count = jobs.filter((job) => job.isTicked && job.title.trim() !== '').length
  return (
    <>
      <div className='flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4 text-[13px]'>
        <p className='flex items-center gap-2 text-fg2'>
          <ProjectAvatar project={project} size='sm' />
          <span className='truncate'>{project?.name}</span>
        </p>
        {note === '' ? null : <p className='wrap-anywhere whitespace-pre-wrap text-fg2'>{note}</p>}
        <ul className='flex flex-col'>
          {sorted.map((job, index) => (
            <PlannedRow
              key={job.id}
              job={job}
              isFirstOfWave={sorted[index - 1]?.wave !== job.wave}
              onChange={changeJob}
            />
          ))}
        </ul>
        <Button
          variant='ghost'
          size='xs'
          onClick={() => setJobs((all) => [...all, newPlannedJob(sorted.at(-1)?.wave ?? 1)])}
          className='-ml-1.5 w-fit shrink-0 text-fg2'
        >
          <PlusIcon />
          <Trans>Add one more</Trans>
        </Button>
      </div>
      <DialogFooter className='mx-0 mb-0 shrink-0 flex-wrap border-t border-line px-5 py-3'>
        <Button variant='ghost' onClick={onStartOver} className='sm:mr-auto'>
          <Trans>Start over</Trans>
        </Button>
        <Button variant='outline' disabled={count === 0} onClick={() => handleAdd(true)}>
          <Trans>Add and queue the waves</Trans>
        </Button>
        <Button disabled={count === 0} onClick={() => handleAdd(false)}>
          <Plural value={count} one='Add # job' other='Add # jobs' />
        </Button>
      </DialogFooter>
    </>
  )
}

type PlannedRowProps = { job: PlannedJob; isFirstOfWave: boolean; onChange: (job: PlannedJob) => void }

const PlannedRow = ({ job, isFirstOfWave, onChange }: PlannedRowProps) => {
  const { t } = useLingui()

  const [isOpen, setIsOpen] = useState(job.title === '')
  const { title, wave, doneWhen, files, isTicked } = job
  const points = doneWhen.length
  const fileCount = files.length
  return (
    <li className='flex flex-col'>
      {isFirstOfWave ? (
        <h3 className='flex items-center gap-2 pt-3 pb-1 text-[12px] text-fg2'>
          <Trans>Wave {wave}</Trans>
          <span aria-hidden className='h-px flex-1 bg-line' />
        </h3>
      ) : null}
      <div className='flex flex-col gap-2 border-b border-line py-2'>
        <div className='flex items-start gap-2'>
          <Checkbox
            checked={isTicked}
            aria-label={t`Add ${title}`}
            onCheckedChange={(checked) => onChange({ ...job, isTicked: checked === true })}
            className='mt-1'
          />
          <div className={cn('flex min-w-0 flex-1 flex-col gap-0.5', !isTicked && 'opacity-60')}>
            <textarea
              rows={1}
              autoFocus={title === ''}
              value={title}
              maxLength={MAX_TITLE_CHARS}
              aria-label={t`Title`}
              placeholder={t`What to build`}
              onChange={(event) => onChange({ ...job, title: event.target.value.replace(/\n/g, ' ') })}
              className='[field-sizing:content] w-full resize-none rounded-[2px] bg-transparent leading-5 text-foreground focus-ring outline-none placeholder:text-muted-foreground'
            />
            {isOpen ? null : (
              <p className='line-clamp-1 font-mono text-[11px] text-muted-foreground' title={files.join('\n')}>
                <Plural value={points} one='# point' other='# points' />
                {' · '}
                <Plural value={fileCount} one='# file' other='# files' />
                {fileCount === 0 ? null : `: ${files.join(', ')}`}
              </p>
            )}
          </div>
          <div role='group' aria-label={t`Wave of ${title}`} className='flex shrink-0 items-center gap-1'>
            <Button
              variant='ghost'
              size='icon-xs'
              aria-label={t`One wave earlier`}
              disabled={wave <= 1}
              onClick={() => onChange({ ...job, wave: wave - 1 })}
            >
              <MinusIcon />
            </Button>
            <span aria-live='polite' className='w-4 text-center font-mono text-[12px] tabular-nums'>
              {wave}
            </span>
            <Button
              variant='ghost'
              size='icon-xs'
              aria-label={t`One wave later`}
              disabled={wave >= MAX_WAVE}
              onClick={() => onChange({ ...job, wave: wave + 1 })}
            >
              <PlusIcon />
            </Button>
          </div>
          <Button
            variant='ghost'
            size='icon-xs'
            aria-expanded={isOpen}
            aria-label={t`Details of ${title}`}
            onClick={() => setIsOpen(!isOpen)}
          >
            <ChevronRightIcon className={cn(isOpen && 'rotate-90')} />
          </Button>
        </div>
        {isOpen ? (
          <div className='flex flex-col gap-3 pb-1 pl-6'>
            <PlannedText
              label={t`Description`}
              value={job.description}
              onChange={(description) => onChange({ ...job, description })}
            />
            <PlannedText
              label={t`Done when, one point per line`}
              value={doneWhen.join('\n')}
              onChange={(text) => onChange({ ...job, doneWhen: linesOf(text) })}
            />
            <PlannedText
              isMono
              label={t`Files it will likely change, one per line`}
              value={files.join('\n')}
              onChange={(text) => onChange({ ...job, files: linesOf(text) })}
            />
          </div>
        ) : null}
      </div>
    </li>
  )
}

const linesOf = (text: string) => (text === '' ? [] : text.split('\n'))

type PlannedTextProps = { label: string; value: string; isMono?: boolean; onChange: (value: string) => void }

const PlannedText = ({ label, value, isMono, onChange }: PlannedTextProps) => (
  <label className='flex flex-col gap-1.5'>
    <span className='text-[12px] text-fg2'>{label}</span>
    <Textarea
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={cn('max-h-52 min-h-14 text-[13px]', isMono && 'font-mono text-[12px]')}
    />
  </label>
)
