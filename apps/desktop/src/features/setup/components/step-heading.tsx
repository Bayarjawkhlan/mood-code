import { Trans, useLingui } from '@lingui/react/macro'
import type { Ref } from 'react'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { SETUP_STEPS } from '../constants'

type StepHeadingProps = { index: number; ref: Ref<HTMLHeadingElement> }

export const StepHeading = ({ index, ref }: StepHeadingProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const step = SETUP_STEPS[index] ?? SETUP_STEPS[0]
  const number = index + 1
  const count = SETUP_STEPS.length
  const about = {
    look: t`Mood Code runs coding agents such as Claude Code and Codex, with an editor and a terminal beside them. Pick how it looks.`,
    agents: t`An agent is a command-line program with an account of its own. One is enough to start.`,
    project: t`A project is a folder with your code. Its languages get completion, errors and formatting in the editor.`,
    extras: t`None of these is needed to start. All of them are in Settings too.`
  }[step.id]
  return (
    <div className='flex flex-col gap-2'>
      {/* The count is part of the heading, so a screen reader says it when the new screen takes the focus. */}
      <h1 ref={ref} tabIndex={-1} className='flex flex-col gap-3 text-[22px] leading-7 font-semibold outline-none'>
        <span className='flex items-center gap-3'>
          <span className='label'>
            <Trans>
              Step {number} of {count}
            </Trans>
          </span>
          <span aria-hidden className='flex gap-1'>
            {SETUP_STEPS.map((entry, position) => (
              <span key={entry.id} className={cn('h-0.5 w-6', position <= index ? 'bg-foreground' : 'bg-line2')} />
            ))}
          </span>
        </span>
        {translate(step.title)}
      </h1>
      <p className='max-w-[640px] text-[13.5px] leading-5 text-pretty text-muted-foreground'>{about}</p>
    </div>
  )
}
