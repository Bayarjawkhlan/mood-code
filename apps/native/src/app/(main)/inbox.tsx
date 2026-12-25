import { useCallback, useMemo, useState } from 'react'

import { FlatList, RefreshControl, View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_INBOX } from '@mood-code/protocol'
import { Redirect, router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { reconnectNow } from '@/connection/session'
import { refreshInbox } from '@/connection/sync'
import { PageHeader } from '@/features/drawer/page-header'
import { type InboxItem, type InboxSection, inboxItems } from '@/features/inbox/utils'
import { needsYou } from '@/features/jobs/board'
import { JobRow } from '@/features/jobs/job-row'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { ThreadRow } from '@/features/threads/thread-row'
import { useNow } from '@/lib/use-now'
import { useConnection, useKnownCapability } from '@/stores/connection'
import { useInbox } from '@/stores/inbox'
import { isAskedInThread, useJobs } from '@/stores/jobs'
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
  const supported = useKnownCapability(CAPABILITY_INBOX)
  const statusKind = useConnection((state) => state.status.kind)
  const inbox = useInbox((state) => state.inbox)
  const threads = useThreads((state) => state.threads)
  const projects = useThreads((state) => state.projects)
  const cards = useJobs((state) => state.cards)
  const [refreshing, setRefreshing] = useState(false)

  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects])
  const items = useMemo(() => {
    if (!inbox) return []
    return inboxItems(
      inbox,
      threads,
      needsYou(cards).filter((card) => !isAskedInThread(card))
    )
  }, [inbox, threads, cards])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    if (statusKind === 'offline') reconnectNow()
    await refreshInbox().catch(() => undefined)
    setRefreshing(false)
  }, [statusKind])

  if (!supported) return <Redirect href='/threads' />

  const header = (
    <View style={{ paddingTop: insets.top + 8, paddingBottom: 6 }}>
      <PageHeader
        title={t`Inbox`}
        right={<GlassCircle icon='compose' label={t`New thread`} onPress={() => router.push('/new-thread')} />}
      />
      <OfflineBanner />
    </View>
  )

  const empty = () => {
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
    if (item.type === 'job') return <JobRow card={item.card} project={projectById.get(item.card.projectId ?? '')} />
    return (
      <ThreadRow thread={item.thread} project={projectById.get(item.thread.projectId ?? '')} now={now} swipe='read' />
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <FlatList
        data={items}
        keyExtractor={(item) =>
          item.type === 'section'
            ? `section:${item.section}`
            : item.type === 'job'
              ? `job:${item.card.id}`
              : item.thread.id
        }
        ListHeaderComponent={header}
        ListEmptyComponent={<View style={{ height: 420 }}>{empty()}</View>}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.textSecondary} />}
        renderItem={renderItem}
      />
    </View>
  )
}
