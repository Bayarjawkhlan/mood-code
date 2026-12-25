import { useCallback, useEffect, useRef, useState } from 'react'

import type { FileSearchQuery, ResultFor } from '@mood-code/protocol'

import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { errorMessage, request } from '@/connection/session'
import { useConnection } from '@/stores/connection'

const WAIT_MS = 400

type Shown = { key: string; result: ResultFor<'searchInFiles'> | null; error: string | null }

const NOTHING: Shown = { key: '', result: null, error: null }

let lastId = 0

export function useFileSearch(projectId: string, query: FileSearchQuery) {
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [shown, setShown] = useState<Shown>(NOTHING)
  const running = useRef<number | null>(null)
  const { pattern, matchCase = false, wholeWord = false, isRegex = false } = query
  const key = pattern === '' ? '' : JSON.stringify([pattern, matchCase, wholeWord, isRegex])

  const stop = useCallback(() => {
    const searchId = running.current
    running.current = null
    if (searchId !== null) request({ type: 'cancelSearchInFiles', projectId, searchId }).catch(() => undefined)
  }, [projectId])

  const search = useCallback(async () => {
    const searchId = ++lastId
    running.current = searchId
    try {
      const result = await request(
        { type: 'searchInFiles', projectId, searchId, query: { pattern, matchCase, wholeWord, isRegex } },
        SLOW_TIMEOUT_MS
      )
      if (running.current === searchId) setShown({ key, result, error: null })
    } catch (failure) {
      if (running.current === searchId) setShown({ key, result: null, error: errorMessage(failure) })
    }
    if (running.current === searchId) running.current = null
  }, [isRegex, key, matchCase, pattern, projectId, wholeWord])

  useEffect(() => {
    if (!connected || key === '') return
    const timer = setTimeout(() => void search(), WAIT_MS)
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [connected, key, search, stop])

  const isCurrent = shown.key === key && key !== ''
  return {
    // The last results stay under a new word until its own are there.
    result: key === '' ? null : shown.result,
    error: isCurrent ? shown.error : null,
    isWaiting: key !== '' && !isCurrent,
    retry: () => {
      setShown(NOTHING)
      void search()
    }
  }
}
