import { useEffect, useRef, useState } from 'react'

import type { AutomationDraft, AutomationReview } from '@mood-code/protocol'

import { errorMessage, request } from '@/connection/session'

const AFTER_MS = 400

// The last answer stays while the next one is on its way, so the summary does not blink with every letter.
export function useReview(draft: AutomationDraft | null, scheduleId: string | null, connected: boolean) {
  const [review, setReview] = useState<AutomationReview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reviewed, setReviewed] = useState<string | null>(null)
  const asks = useRef(0)
  const text = draft === null ? null : JSON.stringify(draft)

  useEffect(() => {
    if (text === null || !connected) return
    const ticket = ++asks.current
    const timer = setTimeout(() => {
      request({
        type: 'reviewAutomation',
        ...(scheduleId !== null && { scheduleId }),
        draft: JSON.parse(text) as AutomationDraft
      }).then(
        (result) => {
          if (ticket !== asks.current) return
          setReview(result.review)
          setReviewed(text)
          setError(null)
        },
        (failure: unknown) => {
          if (ticket === asks.current) setError(errorMessage(failure))
        }
      )
    }, AFTER_MS)
    return () => clearTimeout(timer)
  }, [text, scheduleId, connected])

  return { review, error, isCurrent: reviewed === text }
}
