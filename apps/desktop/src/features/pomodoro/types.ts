import type { Settings } from '@/features/settings/types'

export type PomodoroRules = Pick<
  Settings,
  | 'pomodoroFocusMinutes'
  | 'pomodoroBreakMinutes'
  | 'pomodoroLongBreak'
  | 'pomodoroLongBreakMinutes'
  | 'pomodoroLongBreakEvery'
>

export type PomodoroPhase =
  | { kind: 'idle' }
  | { kind: 'focus'; endsAt: number }
  | { kind: 'paused'; leftMs: number }
  | { kind: 'waitingForTyping'; since: number }
  | { kind: 'break'; endsAt: number; isLong: boolean }
  | { kind: 'breakOver'; isLong: boolean }

export type Pomodoro = {
  phase: PomodoroPhase
  // Focuses that reached a break since the last stop; it picks the long break and the layer's tip.
  focusesDone: number
}

export type PomodoroAction =
  | { kind: 'startFocus' }
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'startBreak' }
  | { kind: 'skipBreak' }
  | { kind: 'stop' }

// What an IDE window tells the main window, which owns the timer.
export type PomodoroMessage = PomodoroAction | { kind: 'typed' } | { kind: 'hello' }

// `waiting` counts the threads that need the user, which only the main window knows.
export type PomodoroShared = Pomodoro & { waiting: number }
