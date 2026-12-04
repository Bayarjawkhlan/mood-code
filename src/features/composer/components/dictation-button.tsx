import { MicIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import type { DictationState } from '../types'

const RING_RADIUS = 9
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

type DictationButtonProps = {
  state: DictationState
  progress?: number
  onClick: () => void
}

export const DictationButton = ({ state, progress, onClick }: DictationButtonProps) => {
  const percent = Math.round(Math.min(1, Math.max(0, progress ?? 0)) * 100)
  const label = {
    idle: 'Dictate',
    downloading: `Downloading the voice model… ${percent}%`,
    recording: 'Stop dictation',
    transcribing: 'Transcribing…'
  }[state]

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-pressed={state === 'recording'}
          disabled={state === 'downloading' || state === 'transcribing'}
          onClick={onClick}
          className={cn(
            'rounded-full text-muted-foreground hover:text-foreground disabled:opacity-100',
            state === 'recording' && 'bg-destructive/15 text-destructive hover:bg-destructive/25 hover:text-destructive'
          )}
        >
          {state === 'downloading' ? (
            <svg viewBox="0 0 24 24" className="size-4.5 -rotate-90" aria-hidden>
              <circle cx="12" cy="12" r={RING_RADIUS} fill="none" stroke="var(--border)" strokeWidth="2.5" />
              <circle
                cx="12"
                cy="12"
                r={RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={RING_LENGTH}
                strokeDashoffset={RING_LENGTH * (1 - percent / 100)}
                className="transition-[stroke-dashoffset] duration-300"
              />
            </svg>
          ) : state === 'transcribing' ? (
            <Spinner />
          ) : (
            <MicIcon className={cn(state === 'recording' && 'animate-pulse')} />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}
