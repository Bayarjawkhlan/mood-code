import { useCallback, useEffect, useMemo, useState } from 'react'

import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import type { ThreadSummary } from '@mood-code/protocol'
import { Redirect, router } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { FilterMenu, type FilterOption } from '@/components/filter-menu'
import { GlassCapsule, GlassCircle } from '@/components/glass'
import { Icon } from '@/components/icon'
import { SearchField } from '@/components/search-field'
import { PillButton, StateView } from '@/components/state-view'
import { StatusCapsule } from '@/components/status-capsule'
import { Txt } from '@/components/text'
import { forgetDesktop, reconnectNow, setEnvironmentFilter } from '@/connection/session'
import type { EnvironmentFilter } from '@/connection/storage'
import { refreshThreads } from '@/connection/sync'
import { SettledDivider, SettledRow, ThreadRow } from '@/features/threads/thread-row'
import {
  environmentNames,
  groupByProject,
  liveEnvironmentFilter,
  projectRunsOn,
  splitThreads,
  whereItRuns
} from '@/features/threads/utils'
import { showActions } from '@/lib/action-sheet'
import { appear, disappear, reflow } from '@/lib/motion'
import { useNow } from '@/lib/use-now'
import { useActiveDesktop, useConnection } from '@/stores/connection'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

type Item =
  | { type: 'group'; projectId: string | null }
  | { type: 'active'; thread: ThreadSummary }
  | { type: 'divider'; count: number }
  | { type: 'settled'; thread: ThreadSummary }
  | { type: 'empty' }

// Only the first time the list loads after launch, not each time the phone reconnects.
let launchHandled = false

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

const THIS_COMPUTER = 'self'
const ENVIRONMENT = 'environment:'

function environmentId(environment: string | null) {
  return environment === null ? THIS_COMPUTER : ENVIRONMENT + environment
}

function environmentFromId(id: string | null): EnvironmentFilter | null {
  if (id === null) return null
  return { environment: id === THIS_COMPUTER ? null : id.slice(ENVIRONMENT.length) }
}

function OfflineBanner() {
  const theme = useTheme()
  const { t } = useLingui()
  const status = useConnection((state) => state.status)
  const desktop = useActiveDesktop()
  if (status.kind !== 'offline' || !desktop) return null
  const name = desktop.machineName
  return (
    <Animated.View
      entering={appear}
      exiting={disappear}
      layout={reflow}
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
                t`Remove ${name}?`,
                [{ label: t`Remove desktop`, destructive: true, onPress: () => void forgetDesktop(desktop.id) }],
                t`The phone forgets this desktop. Pair again from its Settings → Devices.`
              )
            }
            hitSlop={8}
          >
            <Txt variant='meta' weight='semibold' tone='danger'>
              <Trans>Remove</Trans>
            </Txt>
          </Pressable>
        ) : null}
        <Pressable onPress={reconnectNow} hitSlop={8}>
          <Txt variant='meta' weight='semibold' tone='tint'>
            <Trans>Retry now</Trans>
          </Txt>
        </Pressable>
      </View>
    </Animated.View>
  )
}

export default function ThreadsScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const now = useNow(30_000)
  const desktops = useConnection((state) => state.desktops)
  const notice = useConnection((state) => state.notice)
  const statusKind = useConnection((state) => state.status.kind)
  const threads = useThreads((state) => state.threads)
  const projects = useThreads((state) => state.projects)
  const loaded = useThreads((state) => state.loaded)
  const savedEnvironment = useConnection((state) => state.settings.environmentFilter)
  const grouping = useConnection((state) => state.settings.threadGrouping)
  const sorting = useConnection((state) => state.settings.threadSorting)
  const settledSection = useConnection((state) => state.settings.settledSection)
  const openLastThread = useConnection((state) => state.settings.openLastThread)
  const lastThreadId = useConnection((state) => state.settings.lastThreadId)
  const desktopName = useActiveDesktop()?.machineName
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [projectId, setProjectId] = useState<string | null>(null)
  const [settledOpen, setSettledOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects])
  const machineName = useConnection((state) => state.hello?.machineName)
  const ownName = machineName ?? desktopName ?? t`This computer`
  const threadList = useMemo(() => Object.values(threads), [threads])
  const environments = useMemo(() => environmentNames(projects, threadList), [projects, threadList])
  const showEnvironments = environments.length > 1
  const environment = loaded ? liveEnvironmentFilter(savedEnvironment, environments) : savedEnvironment
  const environmentOptions: FilterOption[] = environments.map((name) => ({
    id: environmentId(name),
    label: name ?? ownName
  }))
  const projectOptions: FilterOption[] = projects
    .filter((project) => !project.archived)
    .filter((project) => !environment || projectRunsOn(project, environment.environment, threadList))
    .map((project) => ({ id: project.id, label: project.name }))
  const projectFilter = projectOptions.some((option) => option.id === projectId) ? projectId : null
  const filtered = environment !== null || projectFilter !== null
  const { active, settled } = useMemo(
    () => splitThreads(threads, { projectId: projectFilter, environment, query }, sorting),
    [threads, projectFilter, environment, query, sorting]
  )
  const isSearch = query.trim().length > 0
  const showSettled = settledSection === 'expanded' || settledOpen || isSearch
  const listSettled = settledSection !== 'hidden' || isSearch

  const items = useMemo<Item[]>(() => {
    const list: Item[] = []
    if (grouping === 'project' && projectFilter === null) {
      for (const group of groupByProject(active)) {
        list.push({ type: 'group', projectId: group.projectId })
        for (const thread of group.threads) list.push({ type: 'active', thread })
      }
    } else {
      for (const thread of active) list.push({ type: 'active', thread })
    }
    if (loaded && active.length === 0) list.push({ type: 'empty' })
    if (listSettled && settled.length > 0) {
      list.push({ type: 'divider', count: settled.length })
      if (showSettled) for (const thread of settled) list.push({ type: 'settled', thread })
    }
    return list
  }, [active, settled, showSettled, listSettled, loaded, grouping, projectFilter])

  useEffect(() => {
    if (!loaded || launchHandled) return
    launchHandled = true
    if (openLastThread && lastThreadId && threads[lastThreadId])
      router.push({ pathname: '/thread/[threadId]', params: { threadId: lastThreadId } })
  }, [loaded, openLastThread, lastThreadId, threads])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    if (statusKind === 'offline') reconnectNow()
    await refreshThreads()
    setRefreshing(false)
  }, [statusKind])

  const closeSearch = () => {
    setQuery('')
    setSearching(false)
  }

  const clearFilters = () => {
    setProjectId(null)
    setEnvironmentFilter(null)
  }

  if (desktops.length === 0) return <Redirect href='/welcome' />

  const header = (
    <View style={{ paddingTop: insets.top + 8, paddingBottom: 6 }}>
      <View style={{ height: 52 }}>
        {searching ? (
          <Animated.View
            key='search'
            entering={appear}
            exiting={disappear}
            style={[
              StyleSheet.absoluteFill,
              { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 17, paddingRight: 16 }
            ]}
          >
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder={t`Search threads`}
              autoFocus
              style={{ flex: 1, height: 44, borderRadius: 22 }}
            />
            <GlassCircle icon='close' label={t`Close search`} onPress={closeSearch} />
          </Animated.View>
        ) : (
          <Animated.View
            key='title'
            entering={appear}
            exiting={disappear}
            style={[
              StyleSheet.absoluteFill,
              { flexDirection: 'row', alignItems: 'center', paddingLeft: 17, paddingRight: 16 }
            ]}
          >
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Wordmark />
              <StatusCapsule onPress={() => router.push('/settings')} />
            </View>
            <GlassCapsule
              buttons={[
                { icon: 'settings', label: t`Settings`, onPress: () => router.push('/settings') },
                { icon: 'search', label: t`Search threads`, onPress: () => setSearching(true) }
              ]}
            />
          </Animated.View>
        )}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps='handled'
        contentContainerStyle={{ gap: 8, paddingHorizontal: 17, paddingVertical: 12, alignItems: 'center' }}
      >
        <FilterMenu
          header={t`Filter threads by environment`}
          allLabel={t`All environments`}
          options={environmentOptions}
          selectedId={environment ? environmentId(environment.environment) : null}
          onSelect={(id) => setEnvironmentFilter(environmentFromId(id))}
        />
        <FilterMenu
          header={t`Filter threads by project`}
          allLabel={t`All projects`}
          options={projectOptions}
          selectedId={projectFilter}
          onSelect={setProjectId}
        />
        {filtered ? (
          <Animated.View entering={appear} exiting={disappear}>
            <Pressable
              onPress={clearFilters}
              hitSlop={10}
              accessibilityRole='button'
              accessibilityLabel={t`Clear filters`}
              style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1, paddingHorizontal: 2 })}
            >
              <Icon name='xCircleFill' size={22} color={theme.textTertiary} />
            </Pressable>
          </Animated.View>
        ) : null}
      </ScrollView>
      {notice ? (
        <Animated.View entering={appear} exiting={disappear} layout={reflow}>
          <Pressable
            onPress={() => useConnection.setState({ notice: null })}
            style={{ marginHorizontal: 17, marginBottom: 6 }}
          >
            <Txt variant='meta' tone='warning' selectable>
              {notice}
            </Txt>
          </Pressable>
        </Animated.View>
      ) : null}
      <OfflineBanner />
    </View>
  )

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <Animated.FlatList
        data={items}
        itemLayoutAnimation={reflow}
        keyExtractor={(item) => {
          switch (item.type) {
            case 'active':
            case 'settled':
              return item.thread.id
            case 'group':
              return `group:${item.projectId ?? ''}`
            case 'divider':
            case 'empty':
              return item.type
          }
        }}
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
              <StateView
                loading
                message={statusKind === 'offline' ? t`Waiting for the desktop…` : t`Loading threads…`}
              />
            </View>
          )
        }
        renderItem={({ item }) => {
          switch (item.type) {
            case 'group':
              return (
                <Txt
                  variant='meta'
                  weight='medium'
                  tone='secondary'
                  numberOfLines={1}
                  accessibilityRole='header'
                  style={{ paddingHorizontal: 23, paddingTop: 18, paddingBottom: 6 }}
                >
                  {projectById.get(item.projectId ?? '')?.name ?? t`No project`}
                </Txt>
              )
            case 'active':
              return (
                <ThreadRow
                  thread={item.thread}
                  project={projectById.get(item.thread.projectId ?? '')}
                  environment={showEnvironments ? (whereItRuns(item.thread) ?? ownName) : undefined}
                  now={now}
                />
              )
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
                  <Txt weight='semibold'>{query || filtered ? t`No matching threads` : t`No active threads`}</Txt>
                  <Txt variant='meta' tone='secondary' style={{ textAlign: 'center' }}>
                    {query
                      ? t`Try another word, or clear the search.`
                      : filtered
                        ? t`No active threads match these filters.`
                        : t`Start one with the compose button.`}
                  </Txt>
                  {query ? <PillButton label={t`Clear search`} onPress={() => setQuery('')} /> : null}
                  {!query && filtered ? <PillButton label={t`Clear filters`} onPress={clearFilters} /> : null}
                </View>
              )
          }
        }}
      />
      <View style={{ position: 'absolute', right: 20, bottom: Math.max(insets.bottom, 21) }}>
        <GlassCircle icon='compose' label={t`New thread`} size={62} onPress={() => router.push('/new-thread')} />
      </View>
    </View>
  )
}
