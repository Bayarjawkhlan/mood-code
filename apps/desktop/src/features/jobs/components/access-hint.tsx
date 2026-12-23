import { Trans } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'
import { accessOf } from '../runner'
import { mayStopToAsk } from '../several'
import type { Job } from '../types'
import { offersAuto } from '../utils'

type AccessHintProps = { job: Job; wantsAuto: boolean; onChange: (wantsAuto: boolean) => void; className?: string }

export const AccessHint = ({ job, wantsAuto, onChange, className }: AccessHintProps) => {
  const textRef = useRef<HTMLParagraphElement>(null)
  const hasPressed = useRef(false)
  // The button that had the focus is gone once it was pressed.
  useEffect(() => {
    if (hasPressed.current) textRef.current?.focus()
  }, [wantsAuto])

  if (!mayStopToAsk(accessOf(job))) return null
  const canChange = offersAuto(job)
  const runsOnAuto = canChange && wantsAuto
  return (
    <p
      ref={textRef}
      role='status'
      tabIndex={-1}
      className={cn('text-[12px] leading-4 outline-none', runsOnAuto ? 'text-fg2' : 'text-warn', className)}
    >
      {runsOnAuto ? (
        <Trans>Its agent will run on Auto.</Trans>
      ) : (
        <Trans>Its agent may stop and ask you before a command.</Trans>
      )}{' '}
      {canChange ? (
        <button
          key={String(runsOnAuto)}
          type='button'
          onClick={() => {
            hasPressed.current = true
            onChange(!runsOnAuto)
          }}
          className='rounded-[2px] text-foreground underline underline-offset-3 focus-ring'
        >
          {runsOnAuto ? <Trans>Let it ask</Trans> : <Trans>Let it run on Auto</Trans>}
        </button>
      ) : null}
    </p>
  )
}
