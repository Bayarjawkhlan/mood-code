import { useCallback, useMemo, useState } from 'react'

import { FlatList, Pressable, RefreshControl, ScrollView, View } from 'react-native'

import type { ThreadSummary } from '@mood-code/protocol'
import { Redirect, router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCapsule, GlassCircle } from '@/components/glass'
import { Icon } from '@/components/icon'
import { SearchField } from '@/components/search-field'
import { PillButton, StateView } from '@/components/state-view'
import { StatusCapsule } from '@/components/status-capsule'
import { Txt } from '@/components/text'
import { forgetDesktop, reconnectNow } from '@/connection/session'
import { refreshThreads } from '@/connection/sync'
import { SettledDivider, SettledRow, ThreadRow } from '@/features/threads/thread-row'
import { splitThreads } from '@/features/threads/utils'
import { showActions } from '@/lib/action-sheet'
import { useNow } from '@/lib/use-now'
import { useActiveDesktop, useConnection } from '@/stores/connection'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

type Item =
  | { type: 'active'; thread: ThreadSummary }
  | { type: 'divider'; count: number }
  | { type: 'settled'; thread: ThreadSummary }
  | { type: 'empty' }

function Wordmark() {
  const theme = useTheme()
  return (
    <Txt variant='brand' weight='bold' color={theme.text} style={{ letterSpacing: -0.4 }}>
      Mood{' '}
      <Txt variant='brand' weight='medium' tone='secondary'>
        Code
      </Txt>
    </Txt>
  )
}

function Chip({ label, onPress }: { label: string; onPress: () => void }) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole='button'
      style={({ pressed }) => ({
        height: 30,
        paddingHorizontal: 12,
        borderRadius: 15,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderWidth: 0.5,
        borderColor: theme.glassBorder,
        backgroundColor: theme.glass,
        boxShadow: theme.scheme === 'dark' ? undefined : '0 1px 4px rgba(0, 0, 0, 0.05)',
        opacity: pressed ? 0.6 : 1
      })}
    >
      <Txt variant='meta' numberOfLines={1}>
        {label}
      </Txt>
      <Icon name='chevronDown' size={11} color={theme.textSecondary} weight='semibold' />
    </Pressable>
  )
}

function OfflineBanner() {
  const theme = useTheme()
  const status = useConnection((state) => state.status)
  const desktop = useActiveDesktop()
  if (status.kind !== 'offline' || !desktop) return null
  return (
    <View
      style={{
        marginHorizontal: 17,
        marginTop: 12,
        padding: 14,
        gap: 10,
        borderRadius: 18,
        borderCurve: 'continuous',
        backgroundColor: status.problem === 'unpaired' ? theme.warningSurface : theme.surfaceGroup
      }}
    >
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Icon name={status.problem === 'unreachable' ? 'wifiOff' : 'warning'} size={18} color={theme.textSecondary} />
        <Txt variant='meta' tone='secondary' selectable style={{ flex: 1 }}>
          {status.message}
        </Txt>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
        {status.problem === 'unpaired' ? (
          <Pressable
            onPress={() =>
              showActions(
                `Remove ${desktop.machineName}?`,
                [{ label: 'Remove desktop', destructive: true, onPress: () => void forgetDesktop(desktop.id) }],
                'The phone forgets this desktop. Pair again from its Settings → Devices.'
              )
            }
            hitSlop={8}
          >
            <Txt variant='meta' weight='semibold' tone='danger'>
              Remove
            </Txt>
          </Pressable>
        ) : null}
        <Pressable onPress={reconnectNow} hitSlop={8}>
          <Txt variant='meta' weight='semibold' tone='tint'>
            Retry now
          </Txt>
        </Pressable>
      </View>
    </View>
  )
}

export default function ThreadsScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const now = useNow(30_000)
  const desktops = useConnection((state) => state.desktops)
  const notice = useConnection((state) => state.notice)
  const statusKind = useConnection((state) => state.status.kind)
  const threads = useThreads((state) => state.threads)
  const projects = useThreads((state) => state.projects)
  const loaded = useThreads((state) => state.loaded)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [projectId, setProjectId] = useState<string | null>(null)
  const [settledOpen, setSettledOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects])
  const { active, settled } = useMemo(() => splitThreads(threads, { projectId, query }), [threads, projectId, query])
  const showSettled = settledOpen || query.trim().length > 0

  const items = useMemo<Item[]>(() => {
    const list: Item[] = active.map((thread) => ({ type: 'active', thread }))
    if (loaded && active.length === 0) list.push({ type: 'empty' })
    if (settled.length > 0) {
      list.push({ type: 'divider', count: settled.length })
      if (showSettled) for (const thread of settled) list.push({ type: 'settled', thread })
    }
    return list
  }, [active, settled, showSettled, loaded])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    if (statusKind === 'offline') reconnectNow()
    await refreshThreads()
    setRefreshing(false)
  }, [statusKind])

  const chooseProject = () =>
    showActions('Show threads from', [
      { label: 'All projects', onPress: () => setProjectId(null) },
      ...projects
        .filter((project) => !project.archived)
        .map((project) => ({ label: project.name, onPress: () => setProjectId(project.id) }))
    ])

  if (desktops.length === 0) return <Redirect href='/welcome' />

  const selectedProject = projectId ? projectById.get(projectId) : undefined

  const header = (
    <View style={{ paddingTop: insets.top + 8, paddingBottom: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 17, paddingRight: 16, height: 52 }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Wordmark />
          <StatusCapsule onPress={() => router.push('/settings')} />
        </View>
        <GlassCapsule
          buttons={[
            { icon: 'search', label: 'Search threads', onPress: () => setSearching(true) },
            { icon: 'settings', label: 'Settings', onPress: () => router.push('/settings') }
          ]}
        />
      </View>
      {searching ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 17, marginTop: 10 }}>
          <SearchField
            value={query}
            onChangeText={setQuery}
            placeholder='Search threads'
            autoFocus
            style={{ flex: 1, height: 44 }}
          />
          <GlassCircle
            icon='close'
            label='Close search'
            onPress={() => {
              setQuery('')
              setSearching(false)
            }}
          />
        </View>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 17, paddingVertical: 12 }}
      >
        <Chip label={selectedProject?.name ?? 'All projects'} onPress={chooseProject} />
      </ScrollView>
      {notice ? (
        <Pressable
          onPress={() => useConnection.setState({ notice: null })}
          style={{ marginHorizontal: 17, marginBottom: 6 }}
        >
          <Txt variant='meta' tone='warning' selectable>
            {notice}
          </Txt>
        </Pressable>
      ) : null}
      <OfflineBanner />
    </View>
  )

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <FlatList
        data={items}
        keyExtractor={(item) => (item.type === 'active' || item.type === 'settled' ? item.thread.id : item.type)}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        contentContainerStyle={{ paddingBottom: insets.bottom + 110 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.textSecondary} />
        }
        ListEmptyComponent={
          loaded ? undefined : (
            <View style={{ height: 320 }}>
              <StateView loading message={statusKind === 'offline' ? 'Waiting for the desktop…' : 'Loading threads…'} />
            </View>
          )
        }
        renderItem={({ item }) => {
          switch (item.type) {
            case 'active':
              return <ThreadRow thread={item.thread} project={projectById.get(item.thread.projectId ?? '')} now={now} />
            case 'settled':
              return (
                <SettledRow thread={item.thread} project={projectById.get(item.thread.projectId ?? '')} now={now} />
              )
            case 'divider':
              return (
                <SettledDivider
                  count={item.count}
                  expanded={showSettled}
                  onPress={() => setSettledOpen(!settledOpen)}
                />
              )
            case 'empty':
              return (
                <View style={{ paddingVertical: 48, paddingHorizontal: 40, alignItems: 'center', gap: 6 }}>
                  <Txt weight='semibold'>{query ? 'No matching threads' : 'No active threads'}</Txt>
                  <Txt variant='meta' tone='secondary' style={{ textAlign: 'center' }}>
                    {query ? 'Try another word, or clear the search.' : 'Start one with the compose button.'}
                  </Txt>
                  {query ? <PillButton label='Clear search' onPress={() => setQuery('')} /> : null}
                </View>
              )
          }
        }}
      />
      <View style={{ position: 'absolute', right: 20, bottom: Math.max(insets.bottom, 21) }}>
        <GlassCircle icon='compose' label='New thread' size={62} onPress={() => router.push('/new-thread')} />
      </View>
    </View>
  )
}
