import { useEffect } from 'react'

import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_GIT, CAPABILITY_TURN_CHANGES } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'

import { ScreenHeader } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { FileTree } from '@/features/files/file-tree'
import { loadChanges, loadGitStatus } from '@/features/git/actions'
import { useScopeChanges } from '@/stores/changes'
import { useCapability } from '@/stores/connection'
import { useGitStatus } from '@/stores/git'
import { useProject, useThread } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

const WHOLE_THREAD = { type: 'thread' } as const

export default function FilesScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const { threadId } = useLocalSearchParams<{ threadId: string }>()
  const project = useProject(useThread(threadId)?.projectId)
  const canScope = useCapability(CAPABILITY_TURN_CHANGES)
  const canGit = useCapability(CAPABILITY_GIT)
  const changes = useScopeChanges(threadId, WHOLE_THREAD)
  const status = useGitStatus(threadId)

  // What the thread changed, or the uncommitted changes when the desktop has no snapshot to compare with.
  useEffect(() => {
    const load = async () => {
      if (canScope && (await loadChanges(threadId, WHOLE_THREAD)) === null) return
      if (canGit) await loadGitStatus(threadId)
    }
    void load()
  }, [canGit, canScope, threadId])

  if (!project)
    return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        <StateView title={t`No project`} message={t`This thread has no project, so there are no files to show.`} />
        <ScreenHeader title={t`Files`} />
      </View>
    )
  return (
    <FileTree
      project={project}
      changed={changes?.files ?? status?.files}
      onOpen={(path) => router.push({ pathname: '/thread/[threadId]/file', params: { threadId, path } })}
    />
  )
}
