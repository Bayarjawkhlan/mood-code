import { useCallback, useEffect, useMemo, useState } from 'react'

import { Alert, KeyboardAvoidingView, View } from 'react-native'

import { MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_ARCHIVE, type ThreadSummary } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Icon } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { SearchField } from '@/components/search-field'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { SettingsHeader } from '@/features/settings/settings-page'
import { reflow } from '@/lib/motion'
import { relativeTime } from '@/lib/time'
import { useKeyboardVisible } from '@/lib/use-keyboard-visible'
import { useCapability, useConnection } from '@/stores/connection'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

const UNARCHIVE = 'unarchive'

async function fetchArchived() {
  return (await request({ type: 'listArchivedThreads' })).threads
}

function Notice({ title, message }: { title: string; message: string }) {
  const theme = useTheme()
  return (
    <View
      style={{
        marginHorizontal: 17,
        marginTop: 8,
        padding: 20,
        gap: 6,
        borderRadius: 22,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: theme.rule
      }}
    >
      <Txt weight='bold'>{title}</Txt>
      <Txt variant='meta' tone='secondary'>
        {message}
      </Txt>
    </View>
  )
}

function ArchivedRow({ thread, onUnarchive }: { thread: ThreadSummary; onUnarchive: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const project = useThreads((state) => state.projects.find((candidate) => candidate.id === thread.projectId))
  const when = relativeTime(t, thread.lastActivityAt)
  const name = project?.name
  return (
    <MenuView
      title={thread.title}
      actions={[{ id: UNARCHIVE, title: t`Unarchive`, image: 'arrow.up.bin' }]}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === UNARCHIVE) onUnarchive()
      }}
    >
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={thread.title}
        accessibilityHint={t`Shows the unarchive action`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 12 }}
      >
        <ProjectIcon project={project} size={18} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt numberOfLines={1}>{thread.title}</Txt>
          <Txt variant='meta' tone='secondary' numberOfLines={1}>
            {name ? t`${name} · ${when}` : when}
          </Txt>
        </View>
        <Icon name='ellipsis' size={16} color={theme.textSecondary} />
      </View>
    </MenuView>
  )
}

export default function ArchivedThreadsScreen() {
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const supported = useCapability(CAPABILITY_ARCHIVE)
  const keyboard = useKeyboardVisible()
  const [threads, setThreads] = useState<ThreadSummary[] | null>(null)
  const [query, setQuery] = useState('')

  const load = useCallback(() => {
    fetchArchived()
      .then(setThreads)
      .catch((error: unknown) => Alert.alert(t`Could not load archived threads`, errorMessage(error)))
  }, [t])

  useEffect(() => {
    if (connected && supported) load()
  }, [connected, supported, load])

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return (threads ?? []).filter((thread) => !needle || thread.title.toLowerCase().includes(needle))
  }, [threads, query])

  const unarchive = async (thread: ThreadSummary) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    setThreads((current) => current?.filter((candidate) => candidate.id !== thread.id) ?? null)
    try {
      await request({ type: 'archive', threadId: thread.id, archived: false })
    } catch (error) {
      Alert.alert(t`Could not unarchive the thread`, errorMessage(error))
      load()
    }
  }

  const empty = (() => {
    if (!connected)
      return <Notice title={t`Not connected`} message={t`Connect to the desktop to see its archived threads.`} />
    if (!supported)
      return (
        <Notice
          title={t`Update the desktop`}
          message={t`This desktop’s Mood Code is too old to share its archived threads. Update it, then come back.`}
        />
      )
    if (threads === null) return undefined
    if (query.trim())
      return <Notice title={t`No matching threads`} message={t`Try another word, or clear the search.`} />
    return <Notice title={t`No archived threads`} message={t`Threads you archive on the desktop will appear here.`} />
  })()

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}>
      <Animated.FlatList
        data={connected && supported ? shown : []}
        keyExtractor={(thread) => thread.id}
        itemLayoutAnimation={reflow}
        stickyHeaderIndices={[0]}
        ListHeaderComponent={<SettingsHeader title={t`Archived threads`} />}
        ListEmptyComponent={empty}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        contentContainerStyle={{ paddingBottom: insets.bottom + 96 }}
        renderItem={({ item }) => <ArchivedRow thread={item} onUnarchive={() => void unarchive(item)} />}
      />
      <View
        style={{
          position: 'absolute',
          left: 17,
          right: 17,
          bottom: keyboard ? 10 : Math.max(insets.bottom, 16)
        }}
      >
        <SearchField value={query} onChangeText={setQuery} placeholder={t`Search archived threads`} />
      </View>
    </KeyboardAvoidingView>
  )
}
