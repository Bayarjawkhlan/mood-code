import { useCallback, useEffect, useRef, useState } from 'react'

import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { errorMessage, request } from '@/connection/session'
import { SEARCH_START, type SearchState, needsMore, skipSource, takePage } from '@/features/search/paging'
import { useConnection } from '@/stores/connection'

const WAIT_MS = 300

type Shown = { query: string; state: SearchState; loading: boolean; error: string | null }

const IDLE: Shown = { query: '', state: SEARCH_START, loading: false, error: null }

export function useThreadSearch(typed: string) {
  const connected = useConnection((state) => state.status.kind === 'connected')
  const query = typed.trim()
  const [shown, setShown] = useState<Shown>(IDLE)
  // The desktop ends a search when a newer one starts, and what the old one still answers is of no use.
  const turn = useRef(0)

  const goOn = useCallback(async (asked: string, from: SearchState) => {
    const mine = ++turn.current
    let state = from
    setShown({ query: asked, state, loading: true, error: null })
    do {
      const [source] = state.sources
      if (!source) break
      const { environmentId, cursor } = source
      try {
        const page = await request(
          {
            type: 'searchThreads',
            query: asked,
            ...(cursor !== null && { cursor }),
            ...(environmentId !== null && { environmentId })
          },
          SLOW_TIMEOUT_MS
        )
        if (mine !== turn.current) return
        state = takePage(state, page)
      } catch (failure) {
        if (mine !== turn.current) return
        if (environmentId === null) {
          setShown({ query: asked, state, loading: false, error: errorMessage(failure) })
          return
        }
        state = skipSource(state)
      }
      setShown({ query: asked, state, loading: true, error: null })
    } while (needsMore(from, state))
    setShown({ query: asked, state, loading: false, error: null })
  }, [])

  useEffect(() => {
    turn.current += 1
    if (!connected || query === '') return
    const timer = setTimeout(() => void goOn(query, SEARCH_START), WAIT_MS)
    return () => clearTimeout(timer)
  }, [connected, goOn, query])

  useEffect(
    () => () => {
      turn.current += 1
    },
    []
  )

  const { state, loading, error } = shown
  const isCurrent = shown.query === query
  return {
    hits: query === '' ? [] : state.hits,
    failed: isCurrent ? state.failed : [],
    isWaiting: query !== '' && (!isCurrent || loading),
    isOver: isCurrent && !loading && error === null && state.sources.length === 0,
    error: isCurrent ? error : null,
    more: () => {
      if (isCurrent && !loading && error === null && state.sources.length > 0) void goOn(query, state)
    },
    retry: () => void goOn(query, state)
  }
}
