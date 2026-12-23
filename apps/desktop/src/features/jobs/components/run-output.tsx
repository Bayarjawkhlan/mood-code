import { Trans } from '@lingui/react/macro'
import { formatDuration } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { CheckIcon, XIcon } from 'lucide-react'
import type { CheckRun } from '../types'

export const RunOutput = ({ run }: { run: CheckRun }) => {
  const { command, outcome, output } = run
  const hasPassed = outcome === 'passed'
  return (
    <>
      <p className={cn('flex items-start gap-2', hasPassed ? 'text-foreground' : 'text-warn')}>
        {hasPassed ? (
          <CheckIcon aria-hidden className='mt-0.5 size-3.5 shrink-0 text-fg2' />
        ) : (
          <XIcon aria-hidden className='mt-0.5 size-3.5 shrink-0' />
        )}
        <OutcomeText run={run} />
      </p>
      <p className='font-mono text-[11.5px] wrap-anywhere whitespace-pre-wrap text-fg2'>$ {command}</p>
      {output.trim() === '' || outcome === 'broken' ? null : (
        // A new run opens or closes it anew, whatever the user did with the last one.
        <details key={run.at} open={!hasPassed} className='min-w-0'>
          <summary className='w-fit cursor-default rounded-[2px] text-[12px] text-muted-foreground focus-ring hover:text-foreground'>
            <Trans>Output</Trans>
          </summary>
          <pre
            tabIndex={0}
            className='mt-1.5 max-h-72 overflow-auto rounded-[3px] border border-line px-2.5 py-2 font-mono text-[11.5px] leading-[17px] wrap-anywhere whitespace-pre-wrap text-fg2 focus-ring'
          >
            {output.trim()}
          </pre>
        </details>
      )}
    </>
  )
}

const OutcomeText = ({ run: { outcome, code, durationMs, output } }: { run: CheckRun }) => {
  const time = formatDuration(Math.max(1000, durationMs))
  switch (outcome) {
    case 'passed':
      return <Trans>Passed after {time}</Trans>
    case 'failed':
      return code === null ? (
        <Trans>Failed after {time}</Trans>
      ) : (
        <Trans>
          Failed after {time} with exit code {code}
        </Trans>
      )
    case 'timedOut':
      return <Trans>Stopped at its time limit, after {time}</Trans>
    case 'broken':
      return <Trans>Could not run: {output}</Trans>
  }
}
