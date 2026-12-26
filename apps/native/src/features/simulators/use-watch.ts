import { useCallback, useEffect, useReducer, useState } from 'react'

import { errorMessage, request } from '@/connection/session'
import { listenSimulator } from '@/connection/sync'
import { NOT_WATCHED, watchStep } from '@/features/simulators/watch'

export function useWatch(deviceId: string, isOn: boolean, maxSide: number) {
  const [watch, dispatch] = useReducer(watchStep, NOT_WATCHED)
  const [turn, setTurn] = useState(0)

  useEffect(() => {
    if (!isOn) return
    let current = true
    dispatch({ type: 'start' })
    const stop = listenSimulator((event) => dispatch({ type: 'event', event, deviceId, now: Date.now() }))
    request({ type: 'watchSimulator', deviceId, maxSide }).catch((error: unknown) => {
      if (current) dispatch({ type: 'refused', message: errorMessage(error) })
    })
    return () => {
      current = false
      stop()
      void request({ type: 'unwatchSimulator' }).catch(() => undefined)
    }
  }, [deviceId, isOn, maxSide, turn])

  const again = useCallback(() => setTurn((value) => value + 1), [])
  // A watch that is paused or lost its connection hears nothing, however fresh its last picture is.
  const isPaused = !isOn && watch.phase === 'live'
  return { watch: isPaused ? watchStep(watch, { type: 'start' }) : watch, again }
}
