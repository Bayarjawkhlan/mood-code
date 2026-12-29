import { Trans } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { useSettings } from '@/features/settings/store'
import { XIcon } from 'lucide-react'
import { RELEASED, holdProgress, turnHold } from '../hold'
import { runPomodoro } from '../utils'

const RADIUS = 25
const LENGTH = 2 * Math.PI * RADIUS

// WebKit gives a pressed button's focus to the dialog around it, and that blur would let go at once.
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

// The key is still down when the layer goes, and its repeats would type or send in whatever has the focus next.
const swallowUntilReleased = (key: string) => {
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== key || !event.repeat) return controller.abort()
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener('keydown', handleKeyDown, options)
  window.addEventListener('keyup', () => controller.abort(), options)
  window.addEventListener('blur', () => controller.abort(), options)
}

export const HoldButton = () => {
  const holdMs = useSettings((state) => Number(state.pomodoroHoldSeconds) * 1000)

  const heldKey = useRef<string | null>(null)
  const [hold, setHold] = useState(RELEASED)
  const [now, setNow] = useState(0)

  useEffect(() => {
    if (hold === RELEASED) return
    let frame = 0
    const step = () => {
      const time = performance.now()
      const progress = holdProgress(hold, time, holdMs)
      setNow(time)
      if (hold.isDown && progress === 1) runPomodoro({ kind: 'skipBreak' })
      else if (hold.isDown || progress > 0) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [hold, holdMs])

  useEffect(
    () => () => {
      if (heldKey.current !== null) swallowUntilReleased(heldKey.current)
    },
    []
  )

  const turn = (isDown: boolean) => setHold((state) => turnHold(state, isDown, performance.now(), holdMs))

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    // WebKit does not focus a clicked button, and only a focused one hears that the window lost the focus.
    event.currentTarget.focus()
    turn(true)
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    if (event.repeat) return
    heldKey.current = event.key
    turn(true)
  }

  const handleKeyUp = (event: React.KeyboardEvent) => {
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    heldKey.current = null
    turn(false)
  }

  // A click without a pointer or a key comes from a screen reader, which cannot hold: it starts and stops the ring.
  const handleClick = (event: React.MouseEvent) => {
    if (event.detail === 0) turn(!hold.isDown)
  }

  const progress = holdProgress(hold, now, holdMs)
  return (
    <button
      type='button'
      onPointerDown={handlePointerDown}
      onMouseDown={keepFocus}
      onPointerUp={() => turn(false)}
      onPointerCancel={() => turn(false)}
      onLostPointerCapture={() => turn(false)}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={() => turn(false)}
      onClick={handleClick}
      onContextMenu={(event) => event.preventDefault()}
      className='group flex touch-none flex-col items-center gap-2.5 rounded-md p-2 text-[13px] text-fg2 focus-ring select-none hover:text-foreground'
    >
      <span className='relative flex size-14 items-center justify-center'>
        <svg aria-hidden viewBox='0 0 56 56' className='absolute inset-0 size-full -rotate-90'>
          <circle cx='28' cy='28' r={RADIUS} fill='none' strokeWidth='3' className='stroke-line2' />
          <circle
            cx='28'
            cy='28'
            r={RADIUS}
            fill='none'
            strokeWidth='3'
            strokeDasharray={LENGTH}
            strokeDashoffset={LENGTH * (1 - progress)}
            className='stroke-foreground'
          />
        </svg>
        <XIcon aria-hidden className='size-5' />
      </span>
      {hold.isDown ? <Trans>Keep holding…</Trans> : <Trans>Hold to end the break</Trans>}
    </button>
  )
}
