import { useCallback, useState } from 'react'

import { CAPABILITY_PROJECTS, type ProjectChange, type ProjectDetail } from '@mood-code/protocol'
import { useFocusEffect } from 'expo-router'

import { errorMessage, request } from '@/connection/session'
import { changeProject } from '@/features/projects/actions'
import { useCapability, useConnection } from '@/stores/connection'
import { useProject } from '@/stores/threads'

export function useProjectDetail(projectId: string) {
  const connected = useConnection((state) => state.status.kind === 'connected')
  const canChange = useCapability(CAPABILITY_PROJECTS)
  const project = useProject(projectId)
  const [detail, setDetail] = useState<ProjectDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    () =>
      request({ type: 'getProject', projectId }).then(
        (result) => {
          setDetail(result.project)
          setError(null)
        },
        (failure: unknown) => setError(errorMessage(failure))
      ),
    [projectId]
  )

  const known = JSON.stringify(project)
  // On focus too: a short name that equals the letters of the name changes nothing in the store.
  useFocusEffect(
    useCallback(() => {
      if (connected && canChange && known !== undefined) void load()
    }, [canChange, connected, load, known])
  )

  // Shown at once; the answer, or what is there after a failure, takes its place.
  const change = async (next: ProjectChange, patch: Partial<ProjectDetail>) => {
    setDetail((current) => current && { ...current, ...patch })
    const answer = await changeProject(projectId, next)
    if (answer) setDetail(answer)
    else await load()
  }

  return { project: project ?? detail?.project, detail, error, load, change }
}
