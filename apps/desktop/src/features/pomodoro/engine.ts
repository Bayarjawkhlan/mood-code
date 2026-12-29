import { TYPING_STOPPED_MS, TYPING_WAIT_MAX_MS } from './constants'
import type { Pomodoro, PomodoroAction, PomodoroPhase, PomodoroRules } from './types'

const MINUTE_MS = 60_000

export const IDLE: Pomodoro = { phase: { kind: 'idle' }, focusesDone: 0 }

const isLongBreakDue = (focusesDone: number, rules: PomodoroRules) =>
  rules.pomodoroLongBreak && focusesDone > 0 && focusesDone % rules.pomodoroLongBreakEvery === 0

const breakMs = (isLong: boolean, rules: PomodoroRules) =>
  (isLong ? rules.pomodoroLongBreakMinutes : rules.pomodoroBreakMinutes) * MINUTE_MS

export const isOnBreak = ({ kind }: PomodoroPhase) => kind === 'break' || kind === 'breakOver'

const focusFrom = (now: number, rules: PomodoroRules): PomodoroPhase => ({
  kind: 'focus',
  endsAt: now + rules.pomodoroFocusMinutes * MINUTE_MS
})

const withBreak = ({ focusesDone }: Pomodoro, now: number, rules: PomodoroRules): Pomodoro => {
  const done = focusesDone + 1
  const isLong = isLongBreakDue(done, rules)
  return { phase: { kind: 'break', endsAt: now + breakMs(isLong, rules), isLong }, focusesDone: done }
}

// An action that does not fit the phase changes nothing: two windows can answer the same layer at once.
export const act = (pomodoro: Pomodoro, action: PomodoroAction, now: number, rules: PomodoroRules): Pomodoro => {
  const { phase, focusesDone } = pomodoro
  switch (action.kind) {
    case 'startFocus':
      return phase.kind === 'idle' || phase.kind === 'breakOver'
        ? { phase: focusFrom(now, rules), focusesDone }
        : pomodoro
    case 'pause':
      return phase.kind === 'focus'
        ? { phase: { kind: 'paused', leftMs: Math.max(0, phase.endsAt - now) }, focusesDone }
        : pomodoro
    case 'resume':
      return phase.kind === 'paused' ? { phase: { kind: 'focus', endsAt: now + phase.leftMs }, focusesDone } : pomodoro
    case 'startBreak':
      return phase.kind === 'focus' || phase.kind === 'paused' || phase.kind === 'waitingForTyping'
        ? withBreak(pomodoro, now, rules)
        : pomodoro
    case 'skipBreak':
      return phase.kind === 'break' ? { phase: focusFrom(now, rules), focusesDone } : pomodoro
    case 'stop':
      return phase.kind === 'idle' ? pomodoro : IDLE
  }
}

type Clock = { now: number; lastTickAt: number; lastTypedAt: number }

export const tick = (pomodoro: Pomodoro, { now, lastTickAt, lastTypedAt }: Clock, rules: PomodoroRules): Pomodoro => {
  const { phase, focusesDone } = pomodoro
  switch (phase.kind) {
    case 'idle':
    case 'paused':
    case 'breakOver':
      return pomodoro
    case 'break':
      return now >= phase.endsAt ? { phase: { kind: 'breakOver', isLong: phase.isLong }, focusesDone } : pomodoro
    case 'focus':
    case 'waitingForTyping': {
      // Ticks come twice a second, so a gap as long as a break can only be the computer sleeping.
      const slept = now - lastTickAt
      const isLongDue = isLongBreakDue(focusesDone + 1, rules)
      if (slept >= breakMs(isLongDue, rules))
        return { phase: { kind: 'idle' }, focusesDone: isLongDue ? 0 : focusesDone }
      if (phase.kind === 'focus' && now < phase.endsAt) return pomodoro
      const since = phase.kind === 'focus' ? now : phase.since
      const isTyping = now - lastTypedAt < TYPING_STOPPED_MS
      if (!isTyping || now - since >= TYPING_WAIT_MAX_MS) return withBreak(pomodoro, now, rules)
      return phase.kind === 'focus' ? { phase: { kind: 'waitingForTyping', since }, focusesDone } : pomodoro
    }
  }
}

// Never 0:00, which would look stuck: the next tick moves on.
export const clockText = (leftMs: number) => {
  const seconds = Math.max(1, Math.round(leftMs / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export const minutesLeft = (leftMs: number) => Math.max(1, Math.ceil(leftMs / MINUTE_MS))
