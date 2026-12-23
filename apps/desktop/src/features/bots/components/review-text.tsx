import { cn } from '@/lib/utils'
import { hiddenRuns } from '../hidden'

type ReviewTextProps = { text: string; className?: string }

// The whole text, wrapped and never cut, with hidden characters shown as their code points. `dir` stays ltr so a
// text cannot turn itself around.
export const ReviewText = ({ text, className }: ReviewTextProps) => (
  <pre
    dir='ltr'
    className={cn(
      'rounded-[3px] border border-line bg-panel px-3 py-2.5 font-mono text-[12px] leading-5 wrap-anywhere whitespace-pre-wrap text-fg2 select-text',
      className
    )}
  >
    {hiddenRuns(text).map((run, index) =>
      run.isHidden ? (
        // The runs of one text never move, so the index is a stable key.
        <mark key={index} className='mx-0.5 rounded-[2px] bg-bad px-1 text-[10.5px] text-background'>
          {run.text}
        </mark>
      ) : (
        run.text
      )
    )}
  </pre>
)
