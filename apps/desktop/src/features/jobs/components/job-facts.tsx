import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { formatCount } from '@/features/git/utils'
import { useProviders } from '@/features/models/store'
import { choiceLabel } from '@/features/models/utils'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { formatCost } from '@/features/threads/tool-runs'
import { useWorkspace } from '@/features/workspace/store'
import { cn } from '@/lib/utils'
import { workedLabel } from '../labels'
import { useJobs } from '../store'
import type { Job, JobView } from '../types'

const useJobFacts = (job: Job) => useJobs((state) => state.liveFacts.get(job.id)) ?? job.facts

type JobFactsLineProps = { job: Job; view: JobView; className?: string }

export const JobFactsLine = ({ job, view, className }: JobFactsLineProps) => {
  const { t } = useLingui()
  const facts = useJobFacts(job)
  const agent = useWorkspace((state) =>
    job.threadId === null ? undefined : state.threads.find((thread) => thread.id === job.threadId)?.agent
  )
  const threadChoice = useWorkspace((state) =>
    job.threadId === null ? undefined : state.threads.find((thread) => thread.id === job.threadId)?.choice
  )
  const choice = threadChoice ?? job.choice
  const instance = useProviders((state) => state.instances.find((candidate) => candidate.id === choice?.instanceId))
  const model = useProviders((state) =>
    choice ? choiceLabel(choice, state.catalogs[choice.instanceId]?.models) : null
  )

  const isInFolder = agent !== undefined && job.work === null
  const folderHint = job.isReadOnly
    ? t`It reads in the project folder and cannot change a file.`
    : t`It works in the project folder itself, without a worktree of its own.`
  const kind = agent ?? instance?.kind
  const { subThreads } = view
  const hasLines = facts !== null && facts.added + facts.removed > 0
  const hasTime = facts !== null && facts.workedMs >= 1000
  if (!kind && !hasLines && !hasTime && subThreads === 0) return null
  return (
    <span
      className={cn(
        'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground tabular-nums',
        className
      )}
    >
      {kind ? (
        <span className='inline-flex min-w-0 items-center gap-1' title={model ?? undefined}>
          <AgentLogo agent={kind} icon={instance?.icon} className='size-3' />
          {model ? <span className='max-w-44 truncate'>{model}</span> : null}
        </span>
      ) : null}
      {isInFolder ? (
        <span title={folderHint}>
          {job.isReadOnly ? <Trans>project folder, read only</Trans> : <Trans>project folder</Trans>}
        </span>
      ) : null}
      {hasTime ? <span>{workedLabel(facts.workedMs)}</span> : null}
      {hasLines ? (
        <span className='inline-flex gap-1'>
          <span className='text-diff-added'>+{formatCount(facts.added)}</span>
          <span className='text-diff-deleted'>−{formatCount(facts.removed)}</span>
        </span>
      ) : null}
      {facts?.costUsd ? <span>{formatCost(facts.costUsd)}</span> : null}
      {subThreads > 0 ? <Plural value={subThreads} one='# sub-thread' other='# sub-threads' /> : null}
    </span>
  )
}
