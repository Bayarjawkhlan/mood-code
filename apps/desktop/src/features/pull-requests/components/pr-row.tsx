import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { LabelChip } from '@/features/issues/components/label-chip'
import { timeAgo } from '@/features/issues/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import type { ChecksState, PrSummary, ReviewDecision } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  CircleCheckIcon,
  CircleDotIcon,
  CircleXIcon,
  EyeIcon,
  FileDiffIcon,
  GitBranchIcon,
  MessageSquareIcon,
  ThumbsUpIcon
} from 'lucide-react'
import { PR_STATE_LABELS } from '../constants'
import type { ProjectRepo } from '../types'
import { PrStateBadge, PrStateIcon } from './pr-state-icon'

type PrRowProps = { pr: PrSummary; repos: Array<ProjectRepo>; now: number; onOpen: () => void }

const useRowProject = (pr: PrSummary, repos: Array<ProjectRepo>) => {
  const projectId = repos.find((repo) => repo.repo.toLowerCase() === pr.repo.toLowerCase())?.projectId
  return useWorkspace((state) => state.projects.find((candidate) => candidate.id === projectId) ?? null)
}

export const PrRow = ({ pr, repos, now, onOpen }: PrRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const project = useRowProject(pr, repos)

  const { author, comments, number, title } = pr
  const age = timeAgo(pr.updatedAt, now)
  const state = translate(PR_STATE_LABELS[pr.state])
  return (
    <li>
      <button
        type='button'
        onClick={onOpen}
        aria-label={t`#${number} ${state}: ${title}`}
        className='flex w-full items-start gap-3 border-b px-6 py-3 text-left focus-ring hover:bg-raise/60'
      >
        <IconTooltip label={pr.repo}>
          <span className='mt-0.5 shrink-0'>
            <ProjectAvatar project={project} size='md' />
          </span>
        </IconTooltip>
        <PrStateIcon state={pr.state} className='mt-0.5 size-4 shrink-0' />
        <span className='flex min-w-0 flex-1 flex-col gap-1'>
          <span className='flex min-w-0 flex-wrap items-center gap-1.5'>
            <span className='shrink-0 font-mono text-[12px] text-muted-foreground tabular-nums'>#{pr.number}</span>
            <span className='min-w-0 font-medium text-foreground'>{pr.title}</span>
            {pr.state === 'open' ? null : <PrStateBadge state={pr.state} />}
            {pr.labels.map((label) => (
              <LabelChip key={label.name} label={label} />
            ))}
          </span>
          <span className='flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground'>
            <GitBranchIcon aria-hidden className='size-3 shrink-0' />
            <span className='min-w-0 truncate font-mono text-fg2'>{pr.headRef}</span>
            {project ? <span className='shrink-0'>{project.name}</span> : null}
            <span className='shrink-0'>{author ? t`by ${author} · updated ${age}` : t`updated ${age}`}</span>
          </span>
        </span>
        <span className='flex shrink-0 items-center text-xs text-muted-foreground'>
          <span className='flex w-8 justify-center'>{pr.checks ? <ChecksIcon checks={pr.checks} /> : null}</span>
          <span className='flex w-8 justify-center'>{pr.review ? <ReviewIcon review={pr.review} /> : null}</span>
          <span className='flex w-10 justify-end'>
            {comments > 0 ? (
              <span
                aria-label={plural(comments, { one: '# comment', other: '# comments' })}
                className='flex items-center gap-1 font-mono tabular-nums'
              >
                <MessageSquareIcon className='size-3.5' />
                {comments}
              </span>
            ) : null}
          </span>
        </span>
      </button>
    </li>
  )
}

type PrColumnRowProps = PrRowProps & { isSelected: boolean }

export const PrColumnRow = ({ pr, repos, now, isSelected, onOpen }: PrColumnRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const project = useRowProject(pr, repos)

  const { number, title } = pr
  const state = translate(PR_STATE_LABELS[pr.state])
  return (
    <li>
      <button
        type='button'
        onClick={onOpen}
        aria-label={t`#${number} ${state}: ${title}`}
        aria-current={isSelected ? 'true' : undefined}
        className={cn(
          'flex w-full items-start gap-2.5 border-b border-l-2 border-l-transparent px-3 py-2.5 text-left focus-ring hover:bg-raise/60',
          isSelected && 'border-l-signal bg-raise'
        )}
      >
        <PrStateIcon state={pr.state} className='mt-0.5 size-3.5 shrink-0' />
        <span className='flex min-w-0 flex-1 flex-col gap-1'>
          <span className='truncate text-[13px] font-medium text-foreground'>{pr.title}</span>
          <span className='flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-muted-foreground'>
            <ProjectAvatar project={project} size='xs' />
            <span className='tabular-nums'>#{pr.number}</span>
            <span>{timeAgo(pr.updatedAt, now)}</span>
          </span>
        </span>
        <span className='flex shrink-0 items-center gap-1.5 pt-0.5'>
          {pr.checks ? <ChecksIcon checks={pr.checks} /> : null}
          {pr.review ? <ReviewIcon review={pr.review} /> : null}
        </span>
      </button>
    </li>
  )
}

const ChecksIcon = ({ checks }: { checks: ChecksState }) => {
  const { t } = useLingui()
  switch (checks) {
    case 'passing':
      return <CircleCheckIcon role='img' aria-label={t`Checks passed`} className='size-3.5 text-git-added' />
    case 'failing':
      return <CircleXIcon role='img' aria-label={t`Checks failed`} className='size-3.5 text-git-deleted' />
    case 'pending':
      return <CircleDotIcon role='img' aria-label={t`Checks running`} className='size-3.5 text-amber-500' />
  }
}

const ReviewIcon = ({ review }: { review: ReviewDecision }) => {
  const { t } = useLingui()
  switch (review) {
    case 'approved':
      return <ThumbsUpIcon role='img' aria-label={t`Approved`} className='size-3.5 text-git-added' />
    case 'changesRequested':
      return <FileDiffIcon role='img' aria-label={t`Changes requested`} className='size-3.5 text-git-deleted' />
    case 'required':
      return <EyeIcon role='img' aria-label={t`Review required`} className='size-3.5' />
  }
}
