import { ASK_AGAIN_MS, ASK_AGAIN_TIMES, CONTENT_MODIFIED, SERVER_CANCELLED } from './constants'

export type Asker = { ask: (delay: number) => void; stop: () => void }

const isOutrun = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error.code === CONTENT_MODIFIED || error.code === SERVER_CANCELLED)

// Asks once the editor is quiet, and only the newest question counts. Nothing but a timer is set on a key press.
export const createAsker = (work: (signal: AbortSignal) => Promise<void>): Asker => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let current: AbortController | null = null

  const stop = () => {
    clearTimeout(timer)
    current?.abort()
    current = null
  }

  const run = (tries: number) => {
    const own = new AbortController()
    current = own
    // Marks and hints are extras: a server that fails or answers nonsense only leaves them out.
    work(own.signal).catch((error: unknown) => {
      if (!isOutrun(error) || own.signal.aborted || tries === 0) return
      timer = setTimeout(() => run(tries - 1), ASK_AGAIN_MS)
    })
  }

  return {
    ask: (delay) => {
      stop()
      timer = setTimeout(() => run(ASK_AGAIN_TIMES), delay)
    },
    stop
  }
}
