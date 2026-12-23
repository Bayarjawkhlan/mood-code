import { Trans } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { useSettings } from '@/features/settings/store'
import { cn } from '@/lib/utils'
import { KEEP_AWAKE_AHEAD_MS } from '../constants'
import { useOnBattery } from '../use-battery'

// Null is right now, where it matters once the jobs have started.
type AwakeHintProps = { at: number | null; now: number; className?: string }

export const AwakeHint = ({ at, now, className }: AwakeHintProps) => {
  const keepAwake = useSettings((state) => state.keepAwake)
  const update = useSettings((state) => state.update)
  const isOnBattery = useOnBattery(true)

  const textRef = useRef<HTMLParagraphElement>(null)
  const [isTurnedOn, setTurnedOn] = useState(false)
  // The button that had the focus is gone once it was pressed.
  useEffect(() => {
    if (isTurnedOn) textRef.current?.focus()
  }, [isTurnedOn])

  const handleTurnOn = () => {
    update({ keepAwake: true })
    setTurnedOn(true)
  }

  const isFar = at !== null && at - now > KEEP_AWAKE_AHEAD_MS
  if (keepAwake && !isOnBattery && !isFar && !isTurnedOn) return null
  return (
    <p
      ref={textRef}
      role='status'
      tabIndex={-1}
      className={cn(
        'text-[12px] leading-4 outline-none',
        keepAwake && !isOnBattery ? 'text-fg2' : 'text-warn',
        className
      )}
    >
      {keepAwake ? (
        isTurnedOn ? (
          <>
            <Trans>Keep awake is on.</Trans>{' '}
          </>
        ) : null
      ) : (
        <>
          {at === null ? (
            <Trans>Keep awake is off, so this Mac may fall asleep, and the agents stop until it wakes.</Trans>
          ) : (
            <Trans>
              Keep awake is off, so this Mac may fall asleep before then, and nothing starts while it sleeps.
            </Trans>
          )}{' '}
          <button
            type='button'
            onClick={handleTurnOn}
            className='rounded-[2px] text-foreground underline underline-offset-3 focus-ring'
          >
            <Trans>Turn on Keep awake</Trans>
          </button>{' '}
        </>
      )}
      {keepAwake && isFar ? (
        <>
          <Trans>It holds the Mac from 12 hours before a job on. Until then it may fall asleep.</Trans>{' '}
        </>
      ) : null}
      {isOnBattery ? (
        <span className='mt-1 block first:mt-0'>
          <Trans>
            This Mac runs on battery: it sleeps when its lid is closed, and an empty battery stops everything.
          </Trans>
        </span>
      ) : null}
    </p>
  )
}
