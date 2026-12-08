import { useEffect, useState } from 'react'
import { fetchLatestRelease } from '@/lib/releases'
import type { Release } from '@/lib/releases'

export type ReleaseState = { kind: 'loading' } | { kind: 'ready'; release: Release } | { kind: 'none' }

// One request per page view, shared by every download button on the page.
let pending: Promise<Release | null> | null = null

const latestRelease = () => {
  pending ??= fetchLatestRelease().catch(() => null)
  return pending
}

export const useLatestRelease = () => {
  const [state, setState] = useState<ReleaseState>({ kind: 'loading' })

  useEffect(() => {
    let live = true
    void latestRelease().then((release) => {
      if (live) setState(release ? { kind: 'ready', release } : { kind: 'none' })
    })
    return () => {
      live = false
    }
  }, [])

  return state
}
