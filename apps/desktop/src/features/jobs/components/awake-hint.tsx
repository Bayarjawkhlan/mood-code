import { Trans } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { useSettings } from '@/features/settings/store'
import { cn } from '@/lib/utils'
import { useAwake } from '../use-awake'

type AwakeHintProps = { at: number | null; now: number; className?: string }

export const AwakeHint = ({ at, now, className }: AwakeHintProps) => {
  const update = useSettings((state) => state.update)
  const { keepAwake, isOnBattery, isFar, mayStop } = useAwake(at, now)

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

  if (!mayStop && !isTurnedOn) return null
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
          <Trans>Keep awake starts 12 hours before a planned job. Until then this Mac may fall asleep.</Trans>{' '}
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
