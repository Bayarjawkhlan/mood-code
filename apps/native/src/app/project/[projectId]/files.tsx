import { useEffect, useMemo } from 'react'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_GIT, CAPABILITY_SEARCH } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'

import { GlassCircle } from '@/components/glass'
import { FileTree } from '@/features/files/file-tree'
import { loadGitStatus } from '@/features/git/actions'
import { useCapability } from '@/stores/connection'
import { useGitStatus } from '@/stores/git'
import { useProject, useThreads } from '@/stores/threads'

export default function ProjectFilesScreen() {
  const { t } = useLingui()
  const { projectId } = useLocalSearchParams<{ projectId: string }>()
  const project = useProject(projectId)
  const canGit = useCapability(CAPABILITY_GIT)
  const canSearch = useCapability(CAPABILITY_SEARCH)
  const threads = useThreads((state) => state.threads)
  // The status of the project's own folder can only be asked for through a thread that works in it.
  const threadId = useMemo(
    () => Object.values(threads).find((thread) => thread.projectId === projectId && !thread.worktree)?.id,
    [projectId, threads]
  )
  const status = useGitStatus(threadId ?? '')

  useEffect(() => {
    if (canGit && threadId !== undefined) void loadGitStatus(threadId)
  }, [canGit, threadId])

  return (
    <FileTree
      project={project}
      changed={status?.files}
      right={
        canSearch ? (
          <GlassCircle
            icon='search'
            label={t`Search in files`}
            onPress={() => router.push({ pathname: '/project/[projectId]/search', params: { projectId } })}
          />
        ) : undefined
      }
      onOpen={(path) => router.push({ pathname: '/project/[projectId]/file', params: { projectId, path } })}
    />
  )
}
