import { useCallback, useEffect, useRef, useState } from 'react'

import * as Haptics from 'expo-haptics'

import { errorMessage } from '@/connection/session'
import { type LookAnswer, type LookState, NO_LOOK, afterAnswer } from '@/features/looks/look-state'
import { tellFailure } from '@/features/looks/tell-failure'

// `load` has to keep its identity while the question is the same.
export function useLook<L>(load: () => Promise<L>, failedTitle: string) {
  const [state, setState] = useState<LookState<L>>(NO_LOOK)
  const [sending, setSending] = useState(false)
  // State lands a render later, and a second tap can come before it.
  const busy = useRef(false)
  const asks = useRef(0)

  const read = useCallback(
    (isChanged = false) => {
      const ticket = ++asks.current
      return load().then(
        (look) => {
          if (ticket === asks.current) setState({ look, error: null, isChanged })
        },
        (failure: unknown) => {
          if (ticket === asks.current) setState({ look: null, error: errorMessage(failure), isChanged })
        }
      )
    },
    [load]
  )

  useEffect(() => {
    void read()
  }, [read])

  // The old look goes at once, so nobody answers it while the new one is on its way.
  const ask = (isChanged = false) => {
    setState(NO_LOOK)
    return read(isChanged)
  }

  // Null from `act` means that the person took it back, so the question stays.
  const answer = async (act: () => Promise<LookAnswer<L> | null>) => {
    if (busy.current) return false
    busy.current = true
    setSending(true)
    try {
      const outcome = await act()
      if (outcome === null) return false
      setState((current) => afterAnswer(current, outcome))
      if (!outcome.done) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
        if (outcome.look === null) void ask(true)
      }
      return outcome.done
    } catch (failure) {
      // Whatever failed, the look may be old now.
      const again = ask()
      await tellFailure(failedTitle, failure, () => again)
      return false
    } finally {
      busy.current = false
      setSending(false)
    }
  }

  return { ...state, sending, ask, answer }
}
