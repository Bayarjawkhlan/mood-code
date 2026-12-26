import { useCallback, useEffect, useRef, useState } from 'react'

import type { SimulatorInput } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { errorMessage, request } from '@/connection/session'
import { type SentInput, addInput, dropWaiting, endInput, nextInput, startInput } from '@/features/simulators/inputs'

export type InputProblem = { kind: 'full' } | { kind: 'refused'; message: string }

export function useInputs(deviceId: string, isOn: boolean) {
  const [queue, setQueue] = useState<readonly SentInput[]>([])
  const [problem, setProblem] = useState<InputProblem | null>(null)
  const latest = useRef<readonly SentInput[]>([])
  const counter = useRef(0)
  const round = useRef(0)

  const change = useCallback((next: readonly SentInput[]) => {
    latest.current = next
    setQueue(next)
  }, [])

  // What was meant for a screen that is no longer watched must not reach it later.
  useEffect(() => {
    if (isOn) return
    round.current += 1
    if (latest.current.length > 0) change([])
  }, [isOn, change])

  const drain = useCallback(
    async (mine: number) => {
      const next = () => (mine === round.current ? nextInput(latest.current) : null)
      for (let sent = next(); sent !== null; sent = next()) {
        const { id, input } = sent
        change(startInput(latest.current, id, Date.now()))
        const failure = await request({ type: 'sendSimulatorInput', deviceId, input }).then(() => null, errorMessage)
        if (mine !== round.current) return
        change(endInput(latest.current, id, failure !== null))
        setProblem(failure === null ? null : { kind: 'refused', message: failure })
      }
    },
    [deviceId, change]
  )

  const send = useCallback(
    (input: SimulatorInput) => {
      if (!isOn) return false
      const next = addInput(latest.current, ++counter.current, input)
      if (!next) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
        setProblem({ kind: 'full' })
        return false
      }
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
      setProblem(null)
      change(next)
      void drain(round.current)
      return true
    },
    [isOn, change, drain]
  )

  const dropRest = useCallback(() => change(dropWaiting(latest.current)), [change])
  const clearProblem = useCallback(() => setProblem(null), [])

  useEffect(
    () => () => {
      round.current += 1
    },
    []
  )

  return { queue, problem, send, dropRest, clearProblem }
}
