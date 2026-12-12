import { useCallback, useEffect, useState } from 'react'

import { RefreshControl, ScrollView, View } from 'react-native'

import { Plural, useLingui } from '@lingui/react/macro'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GroupCard, SectionHeader } from '@/components/grouped'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { loadGitStatus } from '@/features/git/actions'
import { ChangeRow } from '@/features/git/change-row'
import { changedCount } from '@/features/git/utils'
import { useConnection } from '@/stores/connection'
import { useGitStatus } from '@/stores/git'
import { useThread } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

export default function ChangesScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const params = useLocalSearchParams<{ threadId: string }>()
  const threadId = params.threadId
  const thread = useThread(threadId)
  const status = useGitStatus(threadId)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [refreshing, setRefreshing] = useState(false)
  const [failed, setFailed] = useState(false)

  const refresh = useCallback(async () => {
    setRefreshing(true)
    setFailed((await loadGitStatus(threadId)) === null)
    setRefreshing(false)
  }, [threadId])

  useEffect(() => {
    if (!connected) return
    let live = true
    void loadGitStatus(threadId).then((loaded) => {
      if (live) setFailed(loaded === null)
    })
    return () => {
      live = false
    }
  }, [connected, threadId])

  const running = thread?.status === 'running'
  const openFile = useCallback(
    (path: string) => router.push({ pathname: '/thread/[threadId]/diff', params: { threadId, path } }),
    [threadId]
  )

  const count = status ? changedCount(status) : 0
  const branch = status?.branch ?? t`Detached HEAD`
  const subtitle = status?.isRepo ? t`${branch} · ${count} changed` : (thread?.title ?? '')
  const staged = status?.files.filter((file) => file.staged) ?? []
  const unstaged = status?.files.filter((file) => !file.staged) ?? []
  const listed = status?.isRepo === true && count > 0

  let body
  if (!status) {
    body = failed ? (
      <StateView
        title={t`Could not read the changes`}
        message={t`The desktop did not answer.`}
        action={{ label: t`Try again`, onPress: () => void refresh() }}
      />
    ) : (
      <StateView loading message={t`Reading the changes…`} />
    )
  } else if (!status.isRepo) {
    body = <StateView title={t`Not a git repository`} message={t`This thread’s folder is not under git.`} />
  } else if (count === 0) {
    body = <StateView title={t`No changes`} message={t`The working tree is clean.`} />
  } else {
    body = (
      <ScrollView
        contentContainerStyle={{ paddingTop: headerInset, paddingBottom: insets.bottom + 110 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      >
        {running ? (
          <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 16 }}>
            {t`The agent is working. Commit, push and discard are available after this turn.`}
          </Txt>
        ) : null}
        {staged.length > 0 ? (
          <>
            <SectionHeader title={t`Staged`} />
            <GroupCard>
              {staged.map((file, index) => (
                <ChangeRow key={file.path} file={file} last={index === staged.length - 1} onPress={openFile} />
              ))}
            </GroupCard>
          </>
        ) : null}
        {unstaged.length > 0 ? (
          <>
            <SectionHeader title={t`Changes`} />
            <GroupCard>
              {unstaged.map((file, index) => (
                <ChangeRow key={file.path} file={file} last={index === unstaged.length - 1} onPress={openFile} />
              ))}
            </GroupCard>
          </>
        ) : null}
        {status.omitted > 0 ? (
          <Txt variant='caption' tone='tertiary' style={{ paddingHorizontal: 23, paddingTop: 12 }}>
            <Plural
              value={status.omitted}
              one='# more file is not listed. Review it on the computer.'
              other='# more files are not listed. Review them on the computer.'
            />
          </Txt>
        ) : null}
      </ScrollView>
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <View style={{ flex: 1, paddingTop: listed ? 0 : headerInset }}>{body}</View>
      {listed ? (
        <View style={{ position: 'absolute', left: 20, right: 20, bottom: insets.bottom + 12 }}>
          <Button
            label={running ? t`Commit after this turn` : t`Commit…`}
            kind='primary'
            grow
            disabled={running || !connected}
            onPress={() =>
              router.push({ pathname: '/thread/[threadId]/commit', params: { threadId, plan: 'commitPush' } })
            }
          />
        </View>
      ) : null}
      <ScreenHeader title={t`Review changes`} subtitle={subtitle} />
    </View>
  )
}
