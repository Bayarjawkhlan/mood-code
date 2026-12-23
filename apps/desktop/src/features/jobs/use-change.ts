import { useEffect, useState } from 'react'
import { ipc } from '@/lib/ipc'
import { errorText } from './now'
import type { ChangeRange } from './review'

type Loaded<T> = { value: T | null; error: string | null }

const NOTHING = { value: null, error: null }

// Read once per key. What a job changed between two commits never changes, so there is nothing to read again.
export const useLoaded = <T>(key: string | null, read: () => Promise<T>): Loaded<T> => {
  const [loaded, setLoaded] = useState<({ key: string } & Loaded<T>) | null>(null)

  useEffect(() => {
    if (key === null) return
    let isCurrent = true
    read().then(
      (value) => isCurrent && setLoaded({ key, value, error: null }),
      (error: unknown) => isCurrent && setLoaded({ key, value: null, error: errorText(error) })
    )
    return () => {
      isCurrent = false
    }
    // The key names everything `read` depends on.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [key])

  return loaded !== null && loaded.key === key ? loaded : NOTHING
}

const keyOf = (range: ChangeRange | null) => range && `${range.root}:${range.from}:${range.to}`

export const useChangedFiles = (range: ChangeRange | null) =>
  useLoaded(keyOf(range), () => (range ? ipc.jobDiffFiles(range.root, range.from, range.to) : Promise.resolve([])))

export const useJobCommits = (range: ChangeRange | null) =>
  useLoaded(keyOf(range), () => (range ? ipc.jobCommits(range.root, range.from, range.to) : Promise.resolve([])))
