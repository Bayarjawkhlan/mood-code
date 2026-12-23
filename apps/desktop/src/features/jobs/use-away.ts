import { useEffect } from 'react'
import { useJobs } from './store'

const STEP_MS = 60_000

const SIGNS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'focus'] as const

// The window can stay open and focused all night, so only a hand on the mouse or the keys means that the user is there.
export const useAway = () => {
  useEffect(() => {
    const seen = () => {
      if (Date.now() - useJobs.getState().seenAt >= STEP_MS) useJobs.getState().markSeen(Date.now())
    }
    const look = () => useJobs.getState().noteAway(Date.now())
    look()
    if (document.hasFocus()) seen()
    const timer = setInterval(look, STEP_MS)
    for (const sign of SIGNS) window.addEventListener(sign, seen, { passive: true })
    return () => {
      clearInterval(timer)
      for (const sign of SIGNS) window.removeEventListener(sign, seen)
    }
  }, [])
}
