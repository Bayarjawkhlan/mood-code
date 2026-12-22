// thread_create can take minutes, and an agent whose call timed out calls again while the first is still being made.
export type OnceLedger<T> = {
  run: (key: string, isRetrySafe: boolean, now: number, make: () => Promise<T>) => Promise<T>
  // `wasSeen` is false when the agent had already given up on this answer.
  settle: (key: string, wasSeen: boolean) => void
}

type Entry<T> = { made: Promise<T>; startedAt: number; isLost: boolean }

// `isRetrySafe`: the agent named the request, so a second call is always the same one. Without a name, two equal calls
// at once may be two workers on purpose, so only one that follows a timeout is a retry.
export const onceLedger = <T>(timeoutMs: number): OnceLedger<T> => {
  const entries = new Map<string, Entry<T>>()
  return {
    run: (key, isRetrySafe, now, make) => {
      const entry = entries.get(key)
      if (entry && (isRetrySafe || entry.isLost || now - entry.startedAt >= timeoutMs)) return entry.made
      const made = make()
      entries.set(key, { made, startedAt: now, isLost: false })
      return made
    },
    settle: (key, wasSeen) => {
      const entry = entries.get(key)
      if (wasSeen) entries.delete(key)
      else if (entry) entry.isLost = true
    }
  }
}
