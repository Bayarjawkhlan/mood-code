import { useCallback, useMemo } from 'react'

import { View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_GIT, CAPABILITY_REVIEW_NOTES } from '@mood-code/protocol'
import * as Clipboard from 'expo-clipboard'
import { router, useLocalSearchParams } from 'expo-router'

import { GlassCircleFace } from '@/components/glass'
import { ScreenHeader } from '@/components/screen-header'
import { request } from '@/connection/session'
import { confirmDiscard } from '@/features/git/actions'
import { DiffBody } from '@/features/git/diff-body'
import { parseScope, scopeParams } from '@/features/git/scopes'
import { fileName, lineCounts } from '@/features/git/utils'
import { useScopeChanges } from '@/stores/changes'
import { useCapability, useConnection } from '@/stores/connection'
import { useGitStatus } from '@/stores/git'
import { useThread } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

export default function DiffScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const params = useLocalSearchParams<{ threadId: string; path: string; scope?: string; turn?: string }>()
  const threadId = params.threadId
  const path = params.path ?? ''
  const { scope: scopeName, turn } = params
  const scope = useMemo(() => parseScope({ scope: scopeName, turn }), [scopeName, turn])
  const thread = useThread(threadId)
  const status = useGitStatus(threadId)
  const changes = useScopeChanges(threadId, scope)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const canGit = useCapability(CAPABILITY_GIT)
  const canNote = useCapability(CAPABILITY_REVIEW_NOTES)
  const workingTree = scope.type === 'uncommitted' && canGit

  const load = useCallback(
    () =>
      workingTree
        ? request({ type: 'gitDiff', threadId, path })
        : request({ type: 'getChangePatch', threadId, scope, path }),
    [workingTree, threadId, path, scope]
  )
  const noteScope = useMemo(() => scopeParams(scope), [scope])

  const file = workingTree
    ? status?.files.find((candidate) => candidate.path === path)
    : changes?.files.find((candidate) => candidate.path === path)
  const counts = file ? lineCounts(file) : null
  const running = thread?.status === 'running'
  const added = counts?.added ?? 0
  const removed = counts?.removed ?? 0
  const oldPath = (file && 'oldPath' in file ? file.oldPath : null) ?? null
  const subtitle = added + removed > 0 ? t`${path} · +${added} −${removed}` : path

  const actions: MenuAction[] = [
    { id: 'copy', title: t`Copy path`, image: 'doc.on.doc' },
    ...(workingTree
      ? [
          {
            id: 'discard',
            title: running ? t`Discard file · after this turn` : t`Discard file`,
            image: 'trash' as const,
            attributes: { destructive: true, disabled: running || !connected || !file }
          }
        ]
      : [])
  ]

  const runAction = (id: string) => {
    if (id === 'copy') void Clipboard.setStringAsync(path)
    if (id === 'discard' && file) confirmDiscard(threadId, path, file.change === 'untracked', () => router.back())
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.surfaceCode }}>
      <DiffBody notesKey={threadId} path={path} oldPath={oldPath} noteScope={noteScope} canNote={canNote} load={load} />
      <ScreenHeader
        title={fileName(path)}
        subtitle={subtitle}
        right={
          <MenuView
            title={fileName(path)}
            actions={actions}
            colorScheme={theme.scheme}
            onPressAction={({ nativeEvent }) => runAction(nativeEvent.event)}
          >
            <View accessible accessibilityRole='button' accessibilityLabel={t`File actions`}>
              <GlassCircleFace icon='ellipsis' />
            </View>
          </MenuView>
        }
      />
    </View>
  )
}
