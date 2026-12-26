import { useCallback, useRef, useState } from 'react'

// State lands a render later, and a second tap can come before it, so a ref decides.
export function useBusy() {
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const run = useCallback((task: () => Promise<unknown>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    void task().finally(() => {
      running.current = false
      setBusy(false)
    })
  }, [])
  return [busy, run] as const
}
