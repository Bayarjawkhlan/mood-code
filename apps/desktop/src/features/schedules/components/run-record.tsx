import { Plural, Trans } from '@lingui/react/macro'
import { MarkdownLink } from '@/components/markdown-link'
import { formatCost } from '@/features/threads/tool-runs'
import { openThreadById } from '@/features/threads/utils'
import { formatDuration } from '@/features/workspace/utils'
import { formatNumber, runTriggerLabel } from '../labels'
import type { ScheduleRun } from '../types'

export const RunRecord = ({ run }: { run: ScheduleRun }) => {
  const { branch, costUsd, endedAt, failedTries, files, pullRequest, reason, startedAt, tokens, trigger } = run
  const isSkipped = run.status === 'skipped'
  const prNumber = pullRequest?.number
  const tokenText = tokens === null ? null : formatNumber(tokens)
  return (
    <div className='flex shrink-0 flex-col gap-1.5 border-b border-line px-5 py-2.5 text-[12.5px]'>
      <p className='flex min-w-0 gap-2'>
        <span className='shrink-0 text-muted-foreground'>{runTriggerLabel(trigger)}</span>
        {trigger.detail === null ? null : trigger.url === null ? (
          <span className='truncate'>{trigger.detail}</span>
        ) : (
          <MarkdownLink href={trigger.url} className='truncate'>
            {trigger.detail}
          </MarkdownLink>
        )}
      </p>
      <p className='flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-[11.5px] text-fg2 tabular-nums'>
        {endedAt === null || isSkipped ? null : <span>{formatDuration(endedAt - startedAt)}</span>}
        {tokenText === null ? null : (
          <span>
            <Trans>{tokenText} tokens</Trans>
          </span>
        )}
        {costUsd === null ? null : <span>{formatCost(costUsd)}</span>}
        {files === null ? null : (
          <span>
            <Plural value={files} one='# file changed' other='# files changed' />
          </span>
        )}
        {branch === null ? null : <span className='break-all'>{branch}</span>}
        {pullRequest === null ? null : (
          <MarkdownLink href={pullRequest.url}>
            <Trans>Pull request #{prNumber}</Trans>
          </MarkdownLink>
        )}
      </p>
      {reason === null || isSkipped ? null : <p className='text-bad'>{reason}</p>}
      {failedTries.length === 0 ? null : (
        <ol className='flex flex-col gap-0.5'>
          {failedTries.map((failedTry, index) => {
            const number = index + 1
            const { threadId } = failedTry
            return (
              <li key={failedTry.endedAt} className='flex min-w-0 gap-2'>
                <span className='shrink-0 text-muted-foreground'>
                  <Trans>Try {number} failed</Trans>
                </span>
                <span className='min-w-0 flex-1 truncate'>{failedTry.reason}</span>
                {threadId === null ? null : (
                  <button type='button' onClick={() => openThreadById(threadId)} className='shrink-0 path-link'>
                    <Trans>Open</Trans>
                  </button>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
