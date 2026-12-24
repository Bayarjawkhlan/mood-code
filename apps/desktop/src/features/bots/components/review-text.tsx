import { cn } from '@/lib/utils'
import type { Span } from '../private'
import { MarkedText } from './marked-text'

type ReviewTextProps = { text: string; spans?: ReadonlyArray<Span>; className?: string | false }

// The whole text, wrapped and never cut, with hidden characters shown as their code points. `dir` stays ltr so a
// text cannot turn itself around.
export const ReviewText = ({ text, spans, className }: ReviewTextProps) => (
  <pre
    dir='ltr'
    className={cn(
      'rounded-[3px] border border-line bg-panel px-3 py-2.5 font-mono text-[12px] leading-5 wrap-anywhere whitespace-pre-wrap text-fg2 select-text',
      className
    )}
  >
    <MarkedText text={text} spans={spans} />
  </pre>
)
