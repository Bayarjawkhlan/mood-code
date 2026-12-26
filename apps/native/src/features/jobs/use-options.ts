import { useEffect, useState } from 'react'

import type { JobKindView, JobRecipeView, ProviderView } from '@mood-code/protocol'

import { request } from '@/connection/session'

export type JobOptions = {
  // Where a new job goes by default.
  projectId: string | null
  recipes: JobRecipeView[]
  kinds: JobKindView[]
  providers: ProviderView[]
  loaded: boolean
}

const EMPTY: JobOptions = { projectId: null, recipes: [], kinds: [], providers: [], loaded: false }

// Without them a job can still be added: the desktop chooses what the phone does not send.
export function useJobOptions(projectId: string | null): JobOptions {
  const [options, setOptions] = useState(EMPTY)
  const [providers, setProviders] = useState<ProviderView[]>([])

  useEffect(() => {
    let live = true
    request({ type: 'getJobOptions' }).then(
      ({ projectId: usual, recipes, kinds }) => {
        if (live) setOptions({ projectId: usual, recipes, kinds, providers: [], loaded: true })
      },
      () => {
        if (live) setOptions({ ...EMPTY, loaded: true })
      }
    )
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    let live = true
    request({ type: 'newThreadOptions', ...(projectId !== null && { projectId }) }).then(
      (result) => {
        if (live) setProviders(result.providers)
      },
      () => undefined
    )
    return () => {
      live = false
    }
  }, [projectId])

  return { ...options, providers }
}
