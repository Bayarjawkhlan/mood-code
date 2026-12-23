import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { StatusRing } from '@/components/status-ring'
import { threadRingState } from '@/features/sidebar/utils'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { openThreadById } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { matchesSearch, threadColumn } from '../board'
import { useJobs } from '../store'
import type { JobColumn } from '../types'
import { canBecomeJob, makeJobOfThread } from '../utils'

export const ThreadCards = ({ column }: { column: JobColumn }) => {
  const showsThreads = useJobs((state) => state.showsThreads)

  return showsThreads && column !== 'pending' ? <ThreadList column={column} /> : null
}

const ThreadList = ({ column }: { column: JobColumn }) => {
  const threads = useWorkspace((state) => state.threads)
  const jobs = useJobs((state) => state.jobs)
  const projectFilter = useJobs((state) => state.projectFilter)
  const search = useJobs((state) => state.search)
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)

  const taken = useMemo(() => new Set(jobs.flatMap((job) => job.threadId ?? [])), [jobs])
  const asks = (thread: Thread) => (approvals[thread.id]?.length ?? 0) > 0 || (questions[thread.id]?.length ?? 0) > 0
  const shown = threads.filter(
    (thread) =>
      !taken.has(thread.id) &&
      canBecomeJob(thread) &&
      threadColumn(thread, asks(thread)) === column &&
      (projectFilter === null || thread.projectId === projectFilter) &&
      matchesSearch([thread.title], search)
  )
  if (shown.length === 0) return null
  return (
    <div className='flex flex-col gap-1.5'>
      <h3 className='flex items-baseline gap-1.5 px-0.5 text-[12px] text-fg2'>
        <Trans>Other threads</Trans>
        <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{shown.length}</span>
      </h3>
      <ul className='flex flex-col'>
        {shown.map((thread) => (
          <ThreadCard key={thread.id} thread={thread} needsYou={asks(thread)} />
        ))}
      </ul>
    </div>
  )
}

const ThreadCard = ({ thread, needsYou }: { thread: Thread; needsYou: boolean }) => {
  const { t } = useLingui()
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === thread.projectId) ?? null)

  const { title } = thread
  return (
    <li className='group/thread relative flex flex-col gap-1 border-b border-line px-1 py-1.5 [contain-intrinsic-size:auto_30px] [content-visibility:auto] last:border-b-0 hover:bg-raise'>
      <button
        type='button'
        aria-label={t`Open the thread ${title}`}
        onClick={() => openThreadById(thread.id)}
        className='absolute inset-0 focus-ring'
      />
      <span className='pointer-events-none flex items-start gap-1.5 text-[12.5px] leading-[18px] text-fg2'>
        <span title={project?.name} className='flex h-[18px] items-center'>
          <ProjectAvatar project={project} size='sm' />
        </span>
        <span className='line-clamp-2 min-w-0 flex-1 wrap-anywhere'>{title}</span>
        <span className='flex h-[18px] items-center'>
          <StatusRing state={threadRingState(thread, needsYou)} className='size-3' />
        </span>
      </span>
      <button
        type='button'
        aria-label={t`Make a job of ${title}`}
        onClick={() => makeJobOfThread(thread.id)}
        className='relative self-start pl-5.5 text-[12px] text-muted-foreground underline decoration-line2 underline-offset-3 focus-ring hover:text-foreground'
      >
        <Trans>Make a job</Trans>
      </button>
    </li>
  )
}
