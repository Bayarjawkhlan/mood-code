import { Trans } from '@lingui/react/macro'
import { ArrowRightIcon } from 'lucide-react'
import type { JobColumn } from '../types'

type ColumnGuideProps = { column: JobColumn; isFiltered: boolean }

// An empty column says what it is for and how a job gets there, so the first look at the board explains it.
export const ColumnGuide = ({ column, isFiltered }: ColumnGuideProps) => {
  if (isFiltered)
    return (
      <p className='px-1 pt-1 text-[12px] text-muted-foreground'>
        <Trans>Nothing here matches.</Trans>
      </p>
    )
  return (
    <div className='flex flex-col gap-2 px-1 pt-1 text-[12px] leading-[17px] text-muted-foreground'>
      <Guide column={column} />
    </div>
  )
}

const Guide = ({ column }: { column: JobColumn }) => {
  switch (column) {
    case 'pending':
      return (
        <>
          <p className='text-fg2'>
            <Trans>Write down what you want built, one job at a time, or paste a whole list.</Trans>
          </p>
          <p>
            <Trans>Nothing runs from here.</Trans>
          </p>
          <Next>
            <Trans>Drag a job to Waiting to queue it.</Trans>
          </Next>
        </>
      )
    case 'waiting':
      return (
        <>
          <p className='text-fg2'>
            <Trans>The queue. Jobs start by themselves, wave after wave or at a time you set.</Trans>
          </p>
          <p>
            <Trans>A job that needs you comes back here and says why.</Trans>
          </p>
          <Next>
            <Trans>Drop a job on Implementing to start it at once.</Trans>
          </Next>
        </>
      )
    case 'implementing':
      return (
        <>
          <p className='text-fg2'>
            <Trans>Agents at work, each in its own thread and its own worktree.</Trans>
          </p>
          <Next>
            <Trans>When one hands in, its job moves to Done.</Trans>
          </Next>
        </>
      )
    case 'done':
      return (
        <>
          <p className='text-fg2'>
            <Trans>Look at what was built, then finish the job or ask for changes.</Trans>
          </p>
          <p>
            <Trans>Nothing is merged or pushed until you do it.</Trans>
          </p>
        </>
      )
  }
}

const Next = ({ children }: { children: React.ReactNode }) => (
  <p className='flex gap-1.5'>
    <ArrowRightIcon aria-hidden className='mt-0.5 size-3 shrink-0' />
    <span>{children}</span>
  </p>
)
