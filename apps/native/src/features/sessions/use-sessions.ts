import { useCallback, useEffect, useRef, useState } from 'react'

import type { SessionSource } from '@mood-code/protocol'

import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { errorMessage, request } from '@/connection/session'
import { type SessionList, firstPage, nextPage, refreshed } from '@/features/sessions/pages'
import { useConnection } from '@/stores/connection'

const PAGE = 50
const WAIT_MS = 300
const POLL_MS = 2000

type Shown = { key: string; list: SessionList | null; error: string | null }

export function useSessions(query: string, source: SessionSource | null) {
  const connected = useConnection((state) => state.status.kind === 'connected')
  const wanted = query.trim()
  const key = JSON.stringify([wanted, source])
  const [shown, setShown] = useState<Shown>({ key: '', list: null, error: null })
  const turn = useRef(0)
  const loadingMore = useRef(false)

  const ask = useCallback(
    (offset: number) =>
      request(
        { type: 'searchSessions', query: wanted, offset, limit: PAGE, ...(source !== null && { source }) },
        SLOW_TIMEOUT_MS
      ),
    [source, wanted]
  )

  const load = useCallback(async () => {
    const mine = ++turn.current
    try {
      const page = await ask(0)
      if (mine === turn.current) setShown({ key, list: firstPage(page), error: null })
    } catch (failure) {
      if (mine === turn.current) setShown({ key, list: null, error: errorMessage(failure) })
    }
  }, [ask, key])

  useEffect(() => {
    if (!connected) return
    const timer = setTimeout(() => void load(), wanted === '' ? 0 : WAIT_MS)
    return () => {
      clearTimeout(timer)
      turn.current += 1
    }
  }, [connected, load, wanted])

  const { list, error } = shown
  const isCurrent = shown.key === key

  // While the desktop still reads sessions there is no event for a new one, so the first page is asked for again.
  useEffect(() => {
    if (!connected || !isCurrent || !list?.indexing) return
    const mine = turn.current
    const timer = setTimeout(() => {
      ask(0).then(
        (page) => {
          if (mine !== turn.current) return
          setShown((current) => (current.list ? { ...current, list: refreshed(current.list, page) } : current))
        },
        () => undefined
      )
    }, POLL_MS)
    return () => clearTimeout(timer)
  }, [ask, connected, isCurrent, list])

  const more = async () => {
    if (!list?.hasMore || !isCurrent || loadingMore.current) return
    const mine = turn.current
    loadingMore.current = true
    try {
      const page = await ask(list.next)
      if (mine !== turn.current) return
      setShown((current) => (current.list ? { ...current, list: nextPage(current.list, page) } : current))
    } catch {
      // The end of the list asks again on the next scroll.
    } finally {
      loadingMore.current = false
    }
  }

  return { list, error: isCurrent ? error : null, isWaiting: !isCurrent, load, more }
}
