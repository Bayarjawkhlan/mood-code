import type { AgentKind, ProviderInstance, ProviderInstanceStatus } from '@/lib/ipc'

export const pendingUpdate = (status: ProviderInstanceStatus | undefined) =>
  status?.update && !status.update.skipped ? status.update : null

export const hasPendingUpdate = (
  instances: ReadonlyArray<ProviderInstance>,
  statuses: Record<string, ProviderInstanceStatus>
) => instances.some((instance) => instance.enabled && pendingUpdate(statuses[instance.id]) !== null)

// Ollama runs Claude Code's binary, so it shares Claude Code's update and skipped version (`providers/updates.rs`).
export const updateFamily = (kind: AgentKind): AgentKind => (kind === 'ollama' ? 'claude' : kind)

type IdleWait = {
  isArmed: () => boolean
  setArmed: (isArmed: boolean) => void
  isBusy: () => boolean
  subscribe: (listener: () => void) => () => void
  run: () => void
}

export const runWhenIdle = ({ isArmed, setArmed, isBusy, subscribe, run }: IdleWait) => {
  if (isArmed()) return 'already' as const
  if (!isBusy()) {
    run()
    return 'ran' as const
  }
  setArmed(true)
  let isDone = false
  const unsubscribe = subscribe(() => {
    if (isDone || isBusy()) return
    isDone = true
    unsubscribe()
    setArmed(false)
    run()
  })
  return 'armed' as const
}

type TurnHolder = { turnStartedAt: number | null; environmentId?: string; runsOn?: string }

export const runningOnBinary = <T extends TurnHolder>(
  threads: ReadonlyArray<T>,
  instanceIdOf: (thread: T) => string,
  statuses: Record<string, ProviderInstanceStatus>,
  binary: string
) =>
  threads.filter(
    (thread) =>
      thread.turnStartedAt !== null &&
      thread.environmentId === undefined &&
      thread.runsOn === undefined &&
      statuses[instanceIdOf(thread)]?.binary === binary
  )
