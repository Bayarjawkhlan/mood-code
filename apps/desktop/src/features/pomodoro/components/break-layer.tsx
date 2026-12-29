import { Plural, Trans } from '@lingui/react/macro'
import { CoverDialog } from '@/components/cover-dialog'
import { Button } from '@/components/ui/button'
import { useNow } from '@/hooks/use-now'
import { useTranslate } from '@/lib/i18n'
import { CoffeeIcon } from 'lucide-react'
import { BREAK_TIPS, TICK_MS } from '../constants'
import { clockText, isOnBreak } from '../engine'
import { isLayerShown, usePomodoro } from '../store'
import { runPomodoro } from '../utils'
import { HoldButton } from './hold-button'

export const BreakLayer = () => {
  const isBreak = usePomodoro((state) => isOnBreak(state.phase))

  return isBreak ? <Layer /> : null
}

const Layer = () => {
  const translate = useTranslate()
  const phase = usePomodoro((state) => state.phase)
  const focusesDone = usePomodoro((state) => state.focusesDone)
  const waiting = usePomodoro((state) => state.waiting)
  const now = useNow(TICK_MS)
  const isShown = usePomodoro((state) => isLayerShown(state, now))

  if (!isShown || (phase.kind !== 'break' && phase.kind !== 'breakOver')) return null

  const tip = BREAK_TIPS[(focusesDone - 1 + BREAK_TIPS.length) % BREAK_TIPS.length] ?? BREAK_TIPS[0]
  const isOver = phase.kind === 'breakOver'
  return (
    <CoverDialog
      labelledBy='break-title'
      describedBy='break-about'
      className='bg-background/70 backdrop-blur-md motion-safe:animate-in motion-safe:duration-500 motion-safe:fade-in'
    >
      {/* The layer covers the title row, so without this strip the window could not be moved. */}
      <div data-tauri-drag-region className='absolute inset-x-0 top-0 h-9.5' />
      <div className='flex h-full flex-col items-center justify-center gap-10 px-10 text-center'>
        <div className='flex flex-col items-center gap-4'>
          <CoffeeIcon aria-hidden className='size-8 text-fg2' />
          <h1 id='break-title' className='text-[15px] font-medium'>
            {isOver ? (
              <Trans>Your break is over</Trans>
            ) : phase.isLong ? (
              <Trans>Long break</Trans>
            ) : (
              <Trans>Break</Trans>
            )}
          </h1>
          {phase.kind === 'break' ? (
            <p role='timer' className='font-mono text-[72px] leading-none tabular-nums'>
              {clockText(phase.endsAt - now)}
            </p>
          ) : null}
          <p id='break-about' className='text-[13.5px] text-fg2'>
            {isOver ? <Trans>Start when you are ready.</Trans> : translate(tip)}
          </p>
        </div>
        {isOver ? (
          <div className='flex items-center gap-2'>
            <Button variant='ghost' onClick={() => runPomodoro({ kind: 'stop' })}>
              <Trans>Stop for now</Trans>
            </Button>
            <Button autoFocus onClick={() => runPomodoro({ kind: 'startFocus' })}>
              <Trans>Start focus</Trans>
            </Button>
          </div>
        ) : (
          <HoldButton />
        )}
      </div>
      {waiting > 0 ? (
        <p className='absolute inset-x-0 bottom-8 text-center text-[13px] text-fg2'>
          <Plural value={waiting} one='# thread is waiting for you' other='# threads are waiting for you' />
        </p>
      ) : null}
    </CoverDialog>
  )
}
