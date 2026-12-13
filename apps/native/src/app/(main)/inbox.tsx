import { useCallback, useMemo, useState } from 'react'

import { FlatList, RefreshControl, View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_INBOX } from '@mood-code/protocol'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCapsule } from '@/components/glass'
import { StateView } from '@/components/state-view'
import { StatusCapsule } from '@/components/status-capsule'
import { Txt } from '@/components/text'
import { Wordmark } from '@/components/wordmark'
import { reconnectNow } from '@/connection/session'
import { refreshInbox } from '@/connection/sync'
import { type InboxItem, type InboxSection, inboxItems } from '@/features/inbox/utils'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { ThreadRow } from '@/features/threads/thread-row'
import { TAB_BAR_HEIGHT } from '@/lib/tab-bar'
import { useNow } from '@/lib/use-now'
import { useCapability, useConnection } from '@/stores/connection'
import { useInbox } from '@/stores/inbox'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

const SECTION_TITLES: Record<InboxSection, MessageDescriptor> = {
  needsYou: msg`Needs you`,
  working: msg`Working`,
  unread: msg`Unread`
}

export default function InboxScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const now = useNow(30_000)
  const supported = useCapability(CAPABILITY_INBOX)
  const statusKind = useConnection((state) => state.status.kind)
  const inbox = useInbox((state) => state.inbox)
  const threads = useThreads((state) => state.threads)
  const projects = useThreads((state) => state.projects)
  const [refreshing, setRefreshing] = useState(false)

  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects])
  const items = useMemo(() => (inbox ? inboxItems(inbox, threads) : []), [inbox, threads])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    if (statusKind === 'offline') reconnectNow()
    await refreshInbox().catch(() => undefined)
    setRefreshing(false)
  }, [statusKind])

  const header = (
    <View style={{ paddingTop: insets.top + 8, paddingBottom: 6 }}>
      <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', paddingLeft: 17, paddingRight: 16 }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Wordmark />
          <StatusCapsule onPress={() => router.push('/settings')} />
        </View>
        <GlassCapsule buttons={[{ icon: 'settings', label: t`Settings`, onPress: () => router.push('/settings') }]} />
      </View>
      <OfflineBanner />
    </View>
  )

  const empty = () => {
    if (!supported)
      return (
        <StateView
          title={t`The Inbox needs a newer desktop app`}
          message={t`Update Mood Code on the computer to see its Inbox here.`}
        />
      )
    if (!inbox)
      return (
        <StateView loading message={statusKind === 'offline' ? t`Waiting for the desktop…` : t`Loading the Inbox…`} />
      )
    return (
      <StateView
        title={t`Nothing needs you`}
        message={t`Threads that wait for you, are working, or finished without being read show here.`}
      />
    )
  }

  const renderItem = ({ item }: { item: InboxItem }) => {
    if (item.type === 'section')
      return (
        <Txt
          variant='label'
          weight='medium'
          tone='secondary'
          accessibilityRole='header'
          style={{ paddingHorizontal: 23, paddingTop: 18, paddingBottom: 6 }}
        >
          {`${t(SECTION_TITLES[item.section])} · ${item.count}`}
        </Txt>
      )
    return (
      <ThreadRow thread={item.thread} project={projectById.get(item.thread.projectId ?? '')} now={now} swipe='read' />
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <FlatList
        data={items}
        keyExtractor={(item) => (item.type === 'section' ? `section:${item.section}` : item.thread.id)}
        ListHeaderComponent={header}
        ListEmptyComponent={<View style={{ height: 420 }}>{empty()}</View>}
        contentContainerStyle={{ paddingBottom: insets.bottom + TAB_BAR_HEIGHT + 24 }}
        refreshControl={
          supported ? (
            <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.textSecondary} />
          ) : undefined
        }
        renderItem={renderItem}
      />
    </View>
  )
}
