import { Trans } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'
import { accessOf } from '../runner'
import { canRunOnAuto, mayStopToAsk } from '../several'
import type { Job } from '../types'

type AccessHintProps = { job: Job; runsOnAuto: boolean; onAuto: () => void; className?: string }

export const AccessHint = ({ job, runsOnAuto, onAuto, className }: AccessHintProps) => {
  const textRef = useRef<HTMLParagraphElement>(null)
  const hasPressed = useRef(false)
  // The button that had the focus is gone once it was pressed.
  useEffect(() => {
    if (runsOnAuto && hasPressed.current) textRef.current?.focus()
  }, [runsOnAuto])

  if (!mayStopToAsk(accessOf(job))) return null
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
        <>
          <Trans>Its agent may stop and ask you before a command.</Trans>{' '}
          {canRunOnAuto(job) ? (
            <button
              type='button'
              onClick={() => {
                hasPressed.current = true
                onAuto()
              }}
              className='rounded-[2px] text-foreground underline underline-offset-3 focus-ring'
            >
              <Trans>Let it run on Auto</Trans>
            </button>
          ) : null}
        </>
      )}
    </p>
  )
}
