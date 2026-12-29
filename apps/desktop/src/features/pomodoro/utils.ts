import { msg, t } from '@lingui/core/macro'
import { threadsNeedingInput } from '@/features/notifications/rules'
import { notifyIfAway, playNotificationSound } from '@/features/notifications/utils'
import { useSettings } from '@/features/settings/store'
import { registerCommands, useShortcuts } from '@/features/shortcuts/store'
import type { Command } from '@/features/shortcuts/types'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { ipc } from '@/lib/ipc'
import { isIdeWindow } from '@/lib/window'
import { HEARTBEAT_MS, TICK_MS } from './constants'
import { act, isOnBreak, tick } from './engine'
import { isBreakLayerUp, usePomodoro } from './store'
import type { Pomodoro, PomodoroAction, PomodoroMessage } from './types'

let lastTypedAt = Number.NEGATIVE_INFINITY

const share = () => {
  const { phase, focusesDone, waiting } = usePomodoro.getState()
  ipc
    .pomodoroStateSend({ phase, focusesDone, waiting })
    .catch((error: unknown) => console.error('Could not share the pomodoro', error))
}

const send = (message: PomodoroMessage) =>
  ipc
    .pomodoroMessageSend(message)
    .catch((error: unknown) => console.error('Could not reach the pomodoro in the main window', error))

const moveTo = (next: Pomodoro) => {
  const { phase, focusesDone } = usePomodoro.getState()
  if (next.phase === phase && next.focusesDone === focusesDone) return
  usePomodoro.setState(next)
  share()
  if (next.phase.kind === 'break') void notifyIfAway(t`Time for a break`, t`Your focus is done.`)
  if (next.phase.kind === 'breakOver') {
    const { pomodoroSound, notifySoundVolume } = useSettings.getState()
    if (pomodoroSound) playNotificationSound('soft', notifySoundVolume)
  }
}

const current = (): Pomodoro => {
  const { phase, focusesDone } = usePomodoro.getState()
  return { phase, focusesDone }
}

export const runPomodoro = (action: PomodoroAction) => {
  if (isIdeWindow) void send(action)
  else moveTo(act(current(), action, Date.now(), useSettings.getState()))
}

// A question that has to be answered, such as unsaved files on quitting, would sit under the layer out of reach.
export const leaveBreak = () => {
  if (isBreakLayerUp()) runPomodoro({ kind: 'stop' })
}

const watchTyping = (onTyped: () => void) => {
  window.addEventListener('keydown', onTyped, true)
  return () => window.removeEventListener('keydown', onTyped, true)
}

let hasStartedByItself = false

export const watchPomodoro = (isSetup: () => boolean) => {
  let lastTickAt = Date.now()
  let sharedAt = 0

  const countWaiting = () => {
    const waiting = threadsNeedingInput(useApprovals.getState().byThread, useQuestions.getState().byThread)
    if (waiting === usePomodoro.getState().waiting) return
    usePomodoro.setState({ waiting })
    share()
  }

  const handleTick = () => {
    const now = Date.now()
    moveTo(tick(current(), { now, lastTickAt, lastTypedAt }, useSettings.getState()))
    // Also right after a sleep, when every IDE window thinks it has not heard from this one for long.
    if (isOnBreak(usePomodoro.getState().phase) && (now - sharedAt >= HEARTBEAT_MS || now - lastTickAt > TICK_MS * 4)) {
      sharedAt = now
      share()
    }
    lastTickAt = now
  }

  countWaiting()
  if (!hasStartedByItself && useSettings.getState().pomodoroStart === 'open' && !isSetup()) {
    runPomodoro({ kind: 'startFocus' })
  }
  hasStartedByItself = true

  const timer = setInterval(handleTick, TICK_MS)
  const stopTyping = watchTyping(() => {
    lastTypedAt = Date.now()
  })
  const stopApprovals = useApprovals.subscribe(countWaiting)
  const stopQuestions = useQuestions.subscribe(countWaiting)
  const stopSettings = useSettings.subscribe((state, previous) => {
    if (state.pomodoroStart !== previous.pomodoroStart && state.pomodoroStart === 'hidden')
      runPomodoro({ kind: 'stop' })
  })
  const stopListening = ipc.onPomodoroMessage((message) => {
    if (message.kind === 'hello') share()
    else if (message.kind === 'typed') lastTypedAt = Date.now()
    else runPomodoro(message)
  })
  // After a reload the IDE windows may still show the break this window has forgotten.
  void stopListening.then(share)
  return () => {
    clearInterval(timer)
    stopTyping()
    stopApprovals()
    stopQuestions()
    stopSettings()
    void stopListening.then((stop) => stop())
  }
}

const NEAR_END_MS = 5_000
const TYPED_EVERY_MS = 400

export const mirrorPomodoro = () => {
  let toldAt = 0
  const stopTyping = watchTyping(() => {
    const now = Date.now()
    const { phase } = usePomodoro.getState()
    const isNearEnd = phase.kind === 'waitingForTyping' || (phase.kind === 'focus' && phase.endsAt - now < NEAR_END_MS)
    if (!isNearEnd || now - toldAt < TYPED_EVERY_MS) return
    toldAt = now
    void send({ kind: 'typed' })
  })
  const stopListening = ipc.onPomodoroState((state) => usePomodoro.setState({ ...state, heardAt: Date.now() }))
  // Asks only once it can hear the answer.
  void stopListening.then(() => send({ kind: 'hello' }))
  return () => {
    stopTyping()
    void stopListening.then((stop) => stop())
  }
}

const COMMANDS: ReadonlyArray<Command> = [
  {
    id: 'pomodoro.startFocus',
    title: msg`Start a focus`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: () => runPomodoro({ kind: 'startFocus' })
  },
  {
    id: 'pomodoro.togglePause',
    title: msg`Pause or resume the focus`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: () => runPomodoro({ kind: usePomodoro.getState().phase.kind === 'paused' ? 'resume' : 'pause' })
  },
  {
    id: 'pomodoro.startBreak',
    title: msg`Start the break now`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: () => runPomodoro({ kind: 'startBreak' })
  },
  {
    id: 'pomodoro.stop',
    title: msg`Stop the pomodoro`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: () => runPomodoro({ kind: 'stop' })
  }
]

export const watchPomodoroCommands = () => {
  const sync = () => {
    if (useSettings.getState().pomodoroStart === 'hidden')
      useShortcuts.getState().unregister(COMMANDS.map((command) => command.id))
    else registerCommands(COMMANDS)
  }
  sync()
  return useSettings.subscribe((state, previous) => {
    if (state.pomodoroStart !== previous.pomodoroStart) sync()
  })
}
