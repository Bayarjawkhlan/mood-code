import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import { BarButton } from '@/features/shell/components/bar-button'
import { useNow } from '@/hooks/use-now'
import { cn } from '@/lib/utils'
import { CoffeeIcon, PauseIcon, TimerIcon } from 'lucide-react'
import { LAST_MINUTE_MS, TICK_MS } from '../constants'
import { clockText, isOnBreak, minutesLeft } from '../engine'
import { usePomodoro } from '../store'
import { runPomodoro } from '../utils'

export const PomodoroTimer = () => {
  const { t } = useLingui()
  const isHidden = useSettings((state) => state.pomodoroStart === 'hidden')
  const isIdle = usePomodoro((state) => state.phase.kind === 'idle')

  if (isHidden) return null

  return (
    <span data-tour='pomodoro' className='flex items-center'>
      {isIdle ? (
        <BarButton
          label={t`Start a focus`}
          command='pomodoro.startFocus'
          onClick={() => runPomodoro({ kind: 'startFocus' })}
        >
          <TimerIcon />
        </BarButton>
      ) : (
        <RunningTimer />
      )}
    </span>
  )
}

const RunningTimer = () => {
  const { t } = useLingui()
  const phase = usePomodoro((state) => state.phase)
  const now = useNow(TICK_MS)

  const isPaused = phase.kind === 'paused'
  const leftMs = isPaused ? phase.leftMs : 'endsAt' in phase ? phase.endsAt - now : 0
  const minutes = minutesLeft(leftMs)
  const isBreakNext = phase.kind === 'waitingForTyping' || phase.kind === 'breakOver'
  const isEnding = phase.kind === 'waitingForTyping' || (phase.kind === 'focus' && leftMs <= LAST_MINUTE_MS)
  const Icon = isPaused ? PauseIcon : isEnding || isOnBreak(phase) ? CoffeeIcon : TimerIcon
  const label = isPaused
    ? t`Pomodoro, paused with ${minutes} min left`
    : phase.kind === 'focus'
      ? t`Pomodoro, ${minutes} min of focus left`
      : t`Pomodoro, break`
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant='ghost'
          size='sm'
          aria-label={label}
          className={cn(
            'gap-1.5 px-2 font-mono text-xs tabular-nums',
            isEnding ? 'text-warn hover:text-warn' : 'text-fg2'
          )}
        >
          <Icon aria-hidden />
          {isBreakNext ? <Trans>Break</Trans> : clockText(leftMs)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='min-w-48'>
        <DropdownMenuGroup>
          {isPaused ? (
            <DropdownMenuItem onSelect={() => runPomodoro({ kind: 'resume' })}>
              <Trans>Resume</Trans>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem disabled={phase.kind !== 'focus'} onSelect={() => runPomodoro({ kind: 'pause' })}>
              <Trans>Pause</Trans>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => runPomodoro({ kind: 'startBreak' })}>
            <Trans>Start break now</Trans>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => runPomodoro({ kind: 'stop' })}>
            <Trans>Stop</Trans>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onSelect={() => useSettingsPage.getState().open('pomodoro')}>
            <Trans>Pomodoro settings</Trans>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
