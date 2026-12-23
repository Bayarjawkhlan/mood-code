export type Asker = { ask: (delay: number) => void; stop: () => void }

// Asks once the editor is quiet, and only the newest question counts. Nothing but a timer is set on a key press.
export const createAsker = (work: (signal: AbortSignal) => Promise<void>): Asker => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let current: AbortController | null = null

  const stop = () => {
    clearTimeout(timer)
    current?.abort()
    current = null
  }

  const run = () => {
    const own = new AbortController()
    current = own
    // Marks and hints are extras: a server that fails or answers nonsense only leaves them out.
    work(own.signal).catch(() => undefined)
  }

  return {
    ask: (delay) => {
      stop()
      timer = setTimeout(run, delay)
    },
    stop
  }
}
