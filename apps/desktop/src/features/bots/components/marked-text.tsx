import { useLingui } from '@lingui/react/macro'
import { hiddenRuns } from '@mood-code/protocol/hidden'
import type { Span } from '../private'

type MarkedTextProps = { text: string; spans?: ReadonlyArray<Span> }

// The parts of one text never move, so their place in it is a stable key.
export const MarkedText = ({ text, spans = [] }: MarkedTextProps) => {
  const { t } = useLingui()

  const parts: Array<{ text: string; isPrivate: boolean }> = []
  let at = 0
  for (const { start, end } of spans) {
    parts.push({ text: text.slice(at, start), isPrivate: false }, { text: text.slice(start, end), isPrivate: true })
    at = end
  }
  parts.push({ text: text.slice(at), isPrivate: false })
  return parts.map((part, index) =>
    part.isPrivate ? (
      <mark key={index} title={t`May be private`} className='rounded-[2px] bg-warn/25 text-foreground'>
        <VisibleText text={part.text} />
      </mark>
    ) : (
      <VisibleText key={index} text={part.text} />
    )
  )
}

const VisibleText = ({ text }: { text: string }) =>
  hiddenRuns(text).map((run, index) =>
    run.isHidden ? (
      <mark key={index} className='mx-0.5 rounded-[2px] bg-bad px-1 text-[10.5px] text-background'>
        {run.text}
      </mark>
    ) : (
      run.text
    )
  )
