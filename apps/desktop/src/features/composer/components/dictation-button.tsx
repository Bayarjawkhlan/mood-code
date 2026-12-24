import { useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { keys } from '@/features/shortcuts/utils'
import type { DictationState } from '@/features/voice/dictation'
import { cn } from '@/lib/utils'
import { MicIcon, XIcon } from 'lucide-react'

const ESCAPE = keys('Escape')
const RING_RADIUS = 9
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

type DictationButtonProps = {
  state: DictationState
  progress?: number
  onClick: () => void
  onCancel: () => void
  isFinishing: boolean
}

export const DictationButton = ({ state, progress, onClick, onCancel, isFinishing }: DictationButtonProps) => {
  const { t } = useLingui()

  const percent = Math.round(Math.min(1, Math.max(0, progress ?? 0)) * 100)
  const label = {
    idle: t`Dictate`,
    downloading: t`Downloading the speech model… ${percent}%. Click for details.`,
    starting: t`Stop dictation`,
    recording: t`Stop dictation`,
    transcribing: t`Transcribing…`
  }[state]

  const cancelLabel = isFinishing ? t`Don’t send` : t`Cancel dictation`
  const isActive = state !== 'idle' && state !== 'downloading'
  return (
    <>
      {isActive ? (
        <IconTooltip label={cancelLabel} combo={ESCAPE} side='top'>
          <Button
            type='button'
            variant='ghost'
            size='icon-sm'
            aria-label={cancelLabel}
            onClick={onCancel}
            className='rounded-sm text-muted-foreground hover:text-foreground'
          >
            <XIcon />
          </Button>
        </IconTooltip>
      ) : null}
      <IconTooltip label={label} command='thread.dictate' side='top'>
        <Button
          type='button'
          variant='ghost'
          size='icon-sm'
          aria-label={label}
          aria-pressed={state === 'starting' || state === 'recording'}
          disabled={state === 'transcribing'}
          onClick={onClick}
          className={cn(
            'rounded-sm text-muted-foreground hover:text-foreground disabled:opacity-100',
            state === 'recording' && 'bg-destructive/15 text-destructive hover:bg-destructive/25 hover:text-destructive'
          )}
        >
          {state === 'downloading' ? (
            <svg viewBox='0 0 24 24' className='size-4.5 -rotate-90' aria-hidden>
              <circle cx='12' cy='12' r={RING_RADIUS} fill='none' stroke='var(--border)' strokeWidth='2.5' />
              <circle
                cx='12'
                cy='12'
                r={RING_RADIUS}
                fill='none'
                stroke='currentColor'
                strokeWidth='2.5'
                strokeLinecap='round'
                strokeDasharray={RING_LENGTH}
                strokeDashoffset={RING_LENGTH * (1 - percent / 100)}
                className='transition-[stroke-dashoffset] duration-300'
              />
            </svg>
          ) : state === 'transcribing' ? (
            <Spinner />
          ) : (
            <MicIcon className={cn(state === 'recording' && 'animate-pulse')} />
          )}
        </Button>
      </IconTooltip>
    </>
  )
}
