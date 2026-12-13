import { useCallback, useEffect, useRef, useState } from 'react'

import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_PULL_REQUESTS, type PullRequestScope, type PullRequestStateFilter } from '@mood-code/protocol'
import { router, useFocusEffect } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { FilterMenu, type FilterOption } from '@/components/filter-menu'
import { GlassCapsule } from '@/components/glass'
import { Icon } from '@/components/icon'
import { StateView } from '@/components/state-view'
import { StatusCapsule } from '@/components/status-capsule'
import { Txt } from '@/components/text'
import { Wordmark } from '@/components/wordmark'
import { errorMessage, reconnectNow, request } from '@/connection/session'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { PullRequestRow } from '@/features/pull-requests/pr-row'
import {
  DEFAULT_FILTERS,
  type PullRequestFilters,
  filtersKey,
  isFiltered,
  listCommand,
  repoProject,
  seenAuthors,
  seenLabels
} from '@/features/pull-requests/utils'
import { appear, disappear } from '@/lib/motion'
import { TAB_BAR_HEIGHT } from '@/lib/tab-bar'
import { useNow } from '@/lib/use-now'
import { useCapability, useConnection } from '@/stores/connection'
import { appendPullRequests, pullRequestKey, setPullRequestList, usePullRequests } from '@/stores/pull-requests'
import { useTheme } from '@/theme/use-theme'

// A list read this recently is not fetched again when the tab comes back into view.
const FRESH_MS = 60_000

export default function PullsScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const now = useNow(30_000)
  const supported = useCapability(CAPABILITY_PULL_REQUESTS)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const statusKind = useConnection((state) => state.status.kind)
  const cached = usePullRequests((state) => state.list)
  const [filters, setFilters] = useState<PullRequestFilters>(DEFAULT_FILTERS)
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const latest = useRef(0)

  const key = filtersKey(filters)
  const list = cached?.key === key ? cached : null
  const shownFailure = failure?.key === key ? failure.message : null
  const repos = cached?.repos ?? []

  const load = useCallback(() => {
    if (!supported || !connected) return Promise.resolve()
    const token = ++latest.current
    const loadKey = filtersKey(filters)
    return request(listCommand(filters, null))
      .then((result) => {
        if (token !== latest.current) return
        const { pullRequests, total, nextCursor, viewer, repos: found } = result
        setPullRequestList({
          key: loadKey,
          pullRequests,
          total,
          nextCursor,
          viewer,
          repos: found,
          fetchedAt: Date.now()
        })
        setFailure(null)
      })
      .catch((error: unknown) => {
        if (token === latest.current) setFailure({ key: loadKey, message: errorMessage(error) })
      })
  }, [filters, supported, connected])

  useEffect(() => {
    void load()
  }, [load])

  useFocusEffect(
    useCallback(() => {
      const current = usePullRequests.getState().list
      if (current && Date.now() - current.fetchedAt > FRESH_MS) void load()
    }, [load])
  )

  const refresh = async () => {
    setRefreshing(true)
    if (statusKind === 'offline') reconnectNow()
    await load()
    setRefreshing(false)
  }

  const loadMore = async () => {
    if (!list?.nextCursor || loadingMore || !connected) return
    setLoadingMore(true)
    try {
      const result = await request(listCommand(filters, list.nextCursor))
      const { pullRequests, total, nextCursor, viewer, repos: found } = result
      appendPullRequests(list.key, { pullRequests, total, nextCursor, viewer, repos: found })
    } catch (error) {
      setFailure({ key, message: errorMessage(error) })
    } finally {
      setLoadingMore(false)
    }
  }

  const change = (patch: Partial<PullRequestFilters>) => setFilters((current) => ({ ...current, ...patch }))

  const projectOptions: FilterOption[] = []
  for (const repo of repos) {
    if (projectOptions.some((option) => option.id === repo.projectId)) continue
    const label = repo.environmentName ? `${repo.projectName} · ${repo.environmentName}` : repo.projectName
    projectOptions.push({ id: repo.projectId, label })
  }
  const stateOptions: { id: PullRequestStateFilter; label: string }[] = [
    { id: 'open', label: t({ message: 'Open', context: 'pull request state' }) },
    { id: 'closed', label: t({ message: 'Closed', context: 'pull request state' }) },
    { id: 'merged', label: t`Merged` }
  ]
  const scopeOptions: { id: PullRequestScope; label: string }[] = [
    { id: 'mine', label: t`Created by me` },
    { id: 'reviewRequested', label: t`Review requested` }
  ]
  const loaded = cached?.pullRequests ?? []
  const labelOptions = seenLabels(loaded, filters.label).map((name) => ({ id: name, label: name }))
  const authorOptions = seenAuthors(loaded, cached?.viewer ?? '', filters.author).map((login) => ({
    id: login,
    label: login
  }))
  const filtered = isFiltered(filters)

  const header = (
    <View style={{ paddingTop: insets.top + 8, paddingBottom: 6 }}>
      <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', paddingLeft: 17, paddingRight: 16 }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Wordmark />
          <StatusCapsule onPress={() => router.push('/settings')} />
        </View>
        <GlassCapsule buttons={[{ icon: 'settings', label: t`Settings`, onPress: () => router.push('/settings') }]} />
      </View>
      {supported ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingHorizontal: 17, paddingVertical: 12, alignItems: 'center' }}
        >
          <FilterMenu
            header={t`Filter pull requests by project`}
            allLabel={t`All projects`}
            placeholder={t`Filters`}
            icon='filter'
            options={projectOptions}
            selectedId={filters.projectId}
            onSelect={(projectId) => change({ projectId })}
          />
          <FilterMenu
            header={t`Pull request state`}
            allLabel={t`All`}
            options={stateOptions}
            selectedId={filters.state === 'all' ? null : filters.state}
            highlight={filters.state !== 'open'}
            onSelect={(id) => change({ state: stateOptions.find((option) => option.id === id)?.id ?? 'all' })}
          />
          <FilterMenu
            header={t`Whose pull requests`}
            allLabel={t`All PRs`}
            options={scopeOptions}
            selectedId={filters.scope === 'all' ? null : filters.scope}
            onSelect={(id) => change({ scope: scopeOptions.find((option) => option.id === id)?.id ?? 'all' })}
          />
          <FilterMenu
            header={t`Filter by label`}
            allLabel={t`All labels`}
            placeholder={t`Labels`}
            options={labelOptions}
            selectedId={filters.label}
            onSelect={(label) => change({ label })}
          />
          <FilterMenu
            header={t`Filter by author`}
            allLabel={t`All authors`}
            placeholder={t`Author`}
            options={authorOptions}
            selectedId={filters.author}
            onSelect={(author) => change({ author })}
          />
          {filtered ? (
            <Animated.View entering={appear} exiting={disappear}>
              <Pressable
                onPress={() => setFilters(DEFAULT_FILTERS)}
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
      ) : null}
      {list && shownFailure ? (
        <Txt variant='meta' tone='warning' selectable style={{ marginHorizontal: 17, marginBottom: 6 }}>
          {shownFailure}
        </Txt>
      ) : null}
      <OfflineBanner />
    </View>
  )

  const empty = () => {
    if (!supported)
      return (
        <StateView
          title={t`Pull requests need a newer desktop app`}
          message={t`Update Mood Code on the computer to see pull requests here.`}
        />
      )
    if (!list && shownFailure)
      return (
        <StateView
          title={t`Couldn't load pull requests`}
          message={shownFailure}
          action={{ label: t`Try again`, onPress: () => void load() }}
        />
      )
    if (!list)
      return (
        <StateView
          loading
          message={statusKind === 'offline' ? t`Waiting for the desktop…` : t`Loading pull requests…`}
        />
      )
    if (list.repos.length === 0)
      return (
        <StateView
          title={t`No project is on GitHub`}
          message={t`Pull requests show for projects whose git remote is on GitHub.`}
        />
      )
    return (
      <StateView
        title={t`No matching pull requests`}
        message={t`Pull requests from the selected environments' projects appear here.`}
      >
        {filtered ? <Button label={t`Clear filters`} onPress={() => setFilters(DEFAULT_FILTERS)} /> : null}
      </StateView>
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <FlatList
        data={list?.pullRequests ?? []}
        keyExtractor={(pr) => pullRequestKey(pr.repo, pr.number)}
        ListHeaderComponent={header}
        ListEmptyComponent={<View style={{ height: 420 }}>{empty()}</View>}
        ListFooterComponent={
          list?.nextCursor && loadingMore ? (
            <ActivityIndicator color={theme.textSecondary} style={{ paddingVertical: 18 }} />
          ) : undefined
        }
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.5}
        contentContainerStyle={{ paddingBottom: insets.bottom + TAB_BAR_HEIGHT + 24 }}
        refreshControl={
          supported ? (
            <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.textSecondary} />
          ) : undefined
        }
        renderItem={({ item }) => <PullRequestRow pr={item} repo={repoProject(repos, item.repo)} now={now} />}
      />
    </View>
  )
}
