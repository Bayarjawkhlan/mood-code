import { useLingui } from '@lingui/react/macro'
import { formatDate } from '@/features/issues/utils'
import type { LinkedPullRequest } from '@/features/workspace/types'
import { useDateFormat } from '@/lib/dates'
import { openPullRequests } from '../utils'
import { PrStateBadge, PrStateIcon } from './pr-state-icon'

export const PrCards = ({ pullRequests }: { pullRequests: ReadonlyArray<LinkedPullRequest> }) => (
  <div className='flex flex-col gap-2'>
    {pullRequests.map((pullRequest) => (
      <PrCard key={`${pullRequest.repo}#${pullRequest.number}`} pullRequest={pullRequest} />
    ))}
  </div>
)

const PrCard = ({ pullRequest }: { pullRequest: LinkedPullRequest }) => {
  const { t } = useLingui()
  useDateFormat()

  const { repo, number, author } = pullRequest
  const opened = pullRequest.createdAt ? formatDate(pullRequest.createdAt) : null
  return (
    <button
      type='button'
      onClick={() => openPullRequests({ repo, number })}
      className='flex w-full max-w-xl flex-col gap-1 rounded-lg border bg-card px-3 py-2.5 text-left focus-ring hover:bg-accent/60'
    >
      <span className='flex items-center gap-2 text-xs text-muted-foreground'>
        <PrStateIcon state={pullRequest.state} isDecorative className='size-4' />
        <span className='min-w-0 truncate'>{`${repo} #${number}`}</span>
        {pullRequest.state ? <PrStateBadge state={pullRequest.state} className='ml-auto' /> : null}
      </span>
      <span className='text-sm font-medium text-foreground'>{pullRequest.title ?? pullRequest.url}</span>
      {author && opened ? <span className='text-xs text-muted-foreground'>{t`${author} opened ${opened}`}</span> : null}
    </button>
  )
}
