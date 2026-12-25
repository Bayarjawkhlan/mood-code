import { useCallback, useEffect, useRef, useState } from 'react'

import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import {
  CAPABILITY_ISSUES,
  CAPABILITY_JOBS,
  type IssueLabelView,
  type IssueRef,
  type IssueRow,
  type IssueStatusFilter,
  MAX_ISSUES_AT_ONCE,
  MAX_ISSUE_SEARCH_CHARS
} from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { Redirect, router, useFocusEffect } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { FilterMenu, type FilterOption } from '@/components/filter-menu'
import { Glass, GlassCircle } from '@/components/glass'
import { Icon } from '@/components/icon'
import { SearchField } from '@/components/search-field'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, reconnectNow, request } from '@/connection/session'
import { PageHeader } from '@/features/drawer/page-header'
import { addIssuesAsJobs, withProject } from '@/features/issues/actions'
import {
  DEFAULT_FILTERS,
  type IssueFilters,
  type IssueWho,
  filtersKey,
  forSource,
  githubSource,
  isFiltered,
  issueFilter,
  linearSource,
  parseSource,
  refParams,
  usualSource
} from '@/features/issues/filters'
import { IssueItem } from '@/features/issues/issue-item'
import { PROBLEM_LABELS } from '@/features/issues/labels'
import { SLOW_TIMEOUT_MS } from '@/features/jobs/request'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { appear, disappear } from '@/lib/motion'
import { useBusy } from '@/lib/use-busy'
import { useNow } from '@/lib/use-now'
import { useConnection, useKnownCapability } from '@/stores/connection'
import { appendIssues, issueKey, setIssueList, setIssueSources, useIssues } from '@/stores/issues'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const FRESH_MS = 60_000
const SEARCH_DELAY_MS = 350
const NO_ISSUES: IssueRow[] = []

export default function IssuesScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const now = useNow(30_000)
  const supported = useKnownCapability(CAPABILITY_ISSUES)
  const hasJobs = useKnownCapability(CAPABILITY_JOBS)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const statusKind = useConnection((state) => state.status.kind)
  const sources = useIssues((state) => state.sources)
  const cached = useIssues((state) => state.list)
  const [filters, setFilters] = useState<IssueFilters>(DEFAULT_FILTERS)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [labels, setLabels] = useState<IssueLabelView[]>([])
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [picks, setPicks] = useState<ReadonlyMap<string, IssueRef> | null>(null)
  const [busy, run] = useBusy()
  const latest = useRef(0)

  const key = filtersKey(filters)
  const list = cached?.key === key ? cached : null
  const shownFailure = failure?.key === key ? failure.message : null
  const source = parseSource(filters.source)
  const isGithub = source?.type === 'github'
  const githubProject = source?.type === 'github' ? source.projectId : null

  const loadSources = useCallback(
    () =>
      request({ type: 'getIssueSources' }, SLOW_TIMEOUT_MS)
        .then(({ sources: found }) => {
          setIssueSources(found)
          const usual = usualSource(found, null)
          if (usual !== null) setFilters((current) => forSource(current, usualSource(found, current.source) ?? usual))
          setFailure(null)
        })
        .catch((error: unknown) => {
          setFailure({ key: filtersKey(DEFAULT_FILTERS), message: errorMessage(error) })
        }),
    []
  )

  useEffect(() => {
    if (supported && connected) void loadSources()
  }, [supported, connected, loadSources])

  const load = useCallback(() => {
    const from = parseSource(filters.source)
    if (!from || !connected) return Promise.resolve()
    const token = ++latest.current
    const loadKey = filtersKey(filters)
    return request({ type: 'listIssues', source: from, filter: issueFilter(filters) }, SLOW_TIMEOUT_MS)
      .then(({ issues, total, nextCursor, leftOut }) => {
        if (token !== latest.current) return
        setIssueList({ key: loadKey, issues, total, nextCursor, leftOut, fetchedAt: Date.now() })
        setFailure(null)
      })
      .catch((error: unknown) => {
        if (token === latest.current) setFailure({ key: loadKey, message: errorMessage(error) })
      })
  }, [filters, connected])

  useEffect(() => {
    void load()
  }, [load])

  useFocusEffect(
    useCallback(() => {
      const current = useIssues.getState().list
      if (current && Date.now() - current.fetchedAt > FRESH_MS) void load()
    }, [load])
  )

  useEffect(() => {
    if (githubProject === null || !connected) return
    let live = true
    request({ type: 'listIssueLabels', projectId: githubProject }, SLOW_TIMEOUT_MS).then(
      (result) => {
        if (live) setLabels(result.labels)
      },
      () => {
        if (live) setLabels([])
      }
    )
    return () => {
      live = false
    }
  }, [githubProject, connected])

  useEffect(() => {
    const timer = setTimeout(
      () => setFilters((current) => (current.search === query ? current : { ...current, search: query })),
      SEARCH_DELAY_MS
    )
    return () => clearTimeout(timer)
  }, [query])

  const picking = picks !== null
  const press = useCallback(
    (issue: IssueRow) => {
      if (!picking) return router.push({ pathname: '/issue', params: refParams(issue.ref) })
      void Haptics.selectionAsync()
      setPicks((current) => {
        const next = new Map(current)
        const id = issueKey(issue.ref)
        if (!next.delete(id) && next.size < MAX_ISSUES_AT_ONCE) next.set(id, issue.ref)
        return next
      })
    },
    [picking]
  )
  const hold = useCallback(
    (issue: IssueRow) => {
      if (!hasJobs || picking) return
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
      setPicks(new Map(issue.jobId === null ? [[issueKey(issue.ref), issue.ref]] : []))
    },
    [hasJobs, picking]
  )

  if (!supported) return <Redirect href='/' />

  const change = (patch: Partial<IssueFilters>) => {
    setPicks(null)
    setFilters((current) => ({ ...current, ...patch }))
  }
  const refresh = async () => {
    setRefreshing(true)
    if (statusKind === 'offline') reconnectNow()
    if (sources && source) await load()
    else await loadSources()
    setRefreshing(false)
  }
  const loadMore = async () => {
    if (!list?.nextCursor || loadingMore || !connected || !source) return
    setLoadingMore(true)
    try {
      const command = { type: 'listIssues' as const, source, filter: issueFilter(filters), after: list.nextCursor }
      const { issues, total, nextCursor, leftOut } = await request(command, SLOW_TIMEOUT_MS)
      appendIssues(list.key, { issues, total, nextCursor, leftOut })
    } catch (error) {
      setFailure({ key, message: errorMessage(error) })
    } finally {
      setLoadingMore(false)
    }
  }
  const closeSearch = () => {
    setSearching(false)
    setQuery('')
  }

  const teamId = source?.type === 'linear' ? source.teamId : null
  const projectId = githubProject ?? sources?.teams.find((team) => team.id === teamId)?.projectId ?? null
  const count = picks?.size ?? 0
  const add = () =>
    withProject(projectId, (chosen) =>
      run(async () => {
        const failed = await addIssuesAsJobs([...(picks?.values() ?? [])], chosen)
        if (failed === null) return
        setPicks(failed.length === 0 ? null : new Map(failed.map((ref) => [issueKey(ref), ref])))
        await load()
      })
    )

  const sourceOptions: FilterOption[] = [
    ...(sources?.repos ?? []).map((repo) => ({ id: githubSource(repo.projectId), label: repo.repo })),
    ...(sources?.teams ?? []).map((team) => ({ id: linearSource(team.id), label: `${team.name} (Linear)` }))
  ]
  const statusOptions: { id: IssueStatusFilter; label: string }[] = [
    { id: 'open', label: t({ message: 'Open', context: 'issue state' }) },
    ...(isGithub ? [] : [{ id: 'backlog' as const, label: t`Backlog` }]),
    { id: 'closed', label: t({ message: 'Closed', context: 'issue state' }) }
  ]
  const whoOptions: { id: IssueWho; label: string }[] = [
    { id: 'assigned', label: t`Assigned to me` },
    { id: 'created', label: t`Created by me` }
  ]
  const sortOptions = [
    { id: 'oldest' as const, label: t`Oldest` },
    { id: 'updated' as const, label: t`Recently updated` },
    ...(isGithub ? [{ id: 'comments' as const, label: t`Most comments` }] : [])
  ]
  const filtered = isFiltered(filters)

  // Both places can fail on their own, and what the other has still shows.
  const problems = [
    sources?.githubProblem ? { place: 'GitHub', text: t(PROBLEM_LABELS[sources.githubProblem]) } : null,
    sources?.linearProblem ? { place: 'Linear', text: t(PROBLEM_LABELS[sources.linearProblem]) } : null
  ].filter((problem) => problem !== null)

  const header = (
    <View style={{ paddingBottom: 6 }}>
      {sources && sourceOptions.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingHorizontal: 17, paddingVertical: 12, alignItems: 'center' }}
        >
          <SourceMenu
            options={sourceOptions}
            selected={filters.source}
            onSelect={(id) => {
              setPicks(null)
              setFilters((current) => forSource(current, id))
            }}
          />
          <FilterMenu
            header={t`Issue state`}
            allLabel={t`All`}
            options={statusOptions}
            selectedId={filters.status === 'all' ? null : filters.status}
            highlight={filters.status !== 'open'}
            onSelect={(id) => change({ status: statusOptions.find((option) => option.id === id)?.id ?? 'all' })}
          />
          <FilterMenu
            header={t`Whose issues`}
            allLabel={t`Everyone’s`}
            options={whoOptions}
            selectedId={filters.who}
            onSelect={(id) => change({ who: whoOptions.find((option) => option.id === id)?.id ?? null })}
          />
          {isGithub && labels.length > 0 ? (
            <FilterMenu
              header={t`Filter by label`}
              allLabel={t`All labels`}
              placeholder={t`Labels`}
              options={labels.map(({ name }) => ({ id: name, label: name }))}
              selectedId={filters.label}
              onSelect={(label) => change({ label })}
            />
          ) : null}
          <FilterMenu
            header={t`Order`}
            allLabel={t`Newest`}
            options={sortOptions}
            selectedId={filters.sort === 'newest' ? null : filters.sort}
            onSelect={(id) => change({ sort: sortOptions.find((option) => option.id === id)?.id ?? 'newest' })}
          />
          {filtered ? (
            <Pressable
              onPress={() => change({ ...DEFAULT_FILTERS, source: filters.source, search: filters.search })}
              hitSlop={11}
              accessibilityRole='button'
              accessibilityLabel={t`Clear filters`}
              style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1, paddingHorizontal: 2 })}
            >
              <Icon name='xCircleFill' size={22} color={theme.textTertiary} />
            </Pressable>
          ) : null}
        </ScrollView>
      ) : null}
      {problems.length > 0 && sourceOptions.length > 0
        ? problems.map(({ place, text }) => (
            <Txt key={place} variant='caption' tone='secondary' style={{ marginHorizontal: 17, marginBottom: 6 }}>
              {`${place}: ${text}`}
            </Txt>
          ))
        : null}
      {list && shownFailure ? (
        <Txt variant='meta' tone='warning' selectable style={{ marginHorizontal: 17, marginBottom: 6 }}>
          {shownFailure}
        </Txt>
      ) : null}
      <OfflineBanner />
    </View>
  )

  const empty = () => {
    if (sources && sourceOptions.length === 0) {
      if (problems.length === 0)
        return (
          <StateView
            title={t`No issues to show`}
            message={t`Issues show for projects whose git remote is on GitHub, and for the teams of Linear.`}
          />
        )
      return (
        <StateView
          title={t`No issues to show`}
          message={problems.map(({ place, text }) => `${place}: ${text}`).join('\n\n')}
          action={{ label: t`Try again`, onPress: () => void loadSources() }}
        />
      )
    }
    if (!list && shownFailure)
      return (
        <StateView
          title={t`Could not load the issues`}
          message={shownFailure}
          action={{ label: t`Try again`, onPress: () => void refresh() }}
        />
      )
    if (!list)
      return (
        <StateView loading message={statusKind === 'offline' ? t`Waiting for the desktop…` : t`Loading the issues…`} />
      )
    return (
      <StateView
        title={t`No issue matches`}
        message={filters.search ? t`Try another word.` : t`There is none in this state.`}
      />
    )
  }

  const leftOut = list?.leftOut ?? 0
  const footer = () => {
    if (list?.nextCursor && loadingMore)
      return <ActivityIndicator color={theme.textSecondary} style={{ paddingVertical: 18 }} />
    if (leftOut === 0) return undefined
    return (
      <Txt variant='caption' tone='secondary' style={{ textAlign: 'center', padding: 18 }}>
        {t`${plural(leftOut, { one: '# more could not be shown here.', other: '# more could not be shown here.' })}`}
      </Txt>
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top + 8 }}>
      <View style={{ height: 52 }}>
        {searching ? (
          <Animated.View
            key='search'
            entering={appear}
            exiting={disappear}
            style={[
              StyleSheet.absoluteFill,
              { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16 }
            ]}
          >
            <SearchField
              value={query}
              onChangeText={(text) => setQuery(text.slice(0, MAX_ISSUE_SEARCH_CHARS))}
              placeholder={t`Search issues`}
              autoFocus
              style={{ flex: 1, height: 44, borderRadius: RADIUS }}
            />
            <GlassCircle icon='close' label={t`Close search`} onPress={closeSearch} />
          </Animated.View>
        ) : (
          <Animated.View key='title' entering={appear} exiting={disappear} style={StyleSheet.absoluteFill}>
            <PageHeader
              title={t`Issues`}
              right={
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <GlassCircle icon='search' label={t`Search issues`} onPress={() => setSearching(true)} />
                  {hasJobs && list && list.issues.length > 0 ? (
                    <GlassCircle
                      icon={picking ? 'close' : 'checklist'}
                      label={picking ? t`Stop picking` : t`Pick issues to add as jobs`}
                      onPress={() => setPicks(picking ? null : new Map())}
                    />
                  ) : null}
                </View>
              }
            />
          </Animated.View>
        )}
      </View>
      <FlatList
        data={list?.issues ?? NO_ISSUES}
        keyExtractor={(issue) => issueKey(issue.ref)}
        renderItem={({ item }) => (
          <IssueItem
            issue={item}
            now={now}
            picked={picks?.has(issueKey(item.ref))}
            onPress={press}
            onLongPress={hold}
          />
        )}
        extraData={picks}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        ListHeaderComponent={header}
        ListEmptyComponent={<View style={{ height: 400 }}>{empty()}</View>}
        ListFooterComponent={footer()}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.5}
        contentContainerStyle={{ paddingBottom: insets.bottom + (picking ? 96 : 24) }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.textSecondary} />
        }
      />
      {picking ? (
        <Animated.View
          entering={appear}
          exiting={disappear}
          style={{ position: 'absolute', left: 13, right: 13, bottom: Math.max(insets.bottom, 12) }}
        >
          <Glass style={{ borderRadius: RADIUS }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 6, paddingLeft: 15 }}>
              <Txt variant='meta' weight='medium' maxFontSizeMultiplier={1.4} style={{ flex: 1 }}>
                {count === 0 ? t`Pick issues` : t`${plural(count, { one: '# picked', other: '# picked' })}`}
              </Txt>
              <View>
                <Button
                  label={t`Add as jobs`}
                  kind='primary'
                  fill
                  disabled={!connected || busy || count === 0}
                  onPress={() => void add()}
                />
              </View>
            </View>
          </Glass>
        </Animated.View>
      ) : null}
    </View>
  )
}

type SourceProps = { options: readonly FilterOption[]; selected: string | null; onSelect: (id: string) => void }

// One place is always open, so this menu has no "all" as the filters do.
function SourceMenu({ options, selected, onSelect }: SourceProps) {
  const { t } = useLingui()
  const [first, ...rest] = options
  if (!first) return null
  return (
    <FilterMenu
      header={t`Where the issues are`}
      allLabel={first.label}
      options={rest}
      selectedId={selected === first.id ? null : selected}
      highlight={false}
      onSelect={(id) => onSelect(id ?? first.id)}
    />
  )
}
