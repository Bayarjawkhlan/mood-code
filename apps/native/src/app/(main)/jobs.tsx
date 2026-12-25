import { useCallback, useEffect, useMemo, useState } from 'react'

import { FlatList, RefreshControl, StyleSheet, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_ISSUES, CAPABILITY_JOBS, type JobColumn, MAX_JOB_SEARCH_CHARS } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { Redirect, router } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { FilterMenu, type FilterOption } from '@/components/filter-menu'
import { GlassCircle, GlassCircleFace } from '@/components/glass'
import { SearchField } from '@/components/search-field'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { reconnectNow, request } from '@/connection/session'
import { loadFinishedJobs, loadJobBoard } from '@/connection/sync'
import { PageHeader } from '@/features/drawer/page-header'
import { AwayCard } from '@/features/jobs/away-card'
import { type BoardRow, type FoundRow, boardRows, columnCounts, foundRows } from '@/features/jobs/board'
import { ColumnPager } from '@/features/jobs/column-pager'
import { ColumnTabs } from '@/features/jobs/column-tabs'
import { FactoryLine } from '@/features/jobs/factory-line'
import { JobRow } from '@/features/jobs/job-row'
import { COLUMN_LABELS, groupLabel } from '@/features/jobs/labels'
import { LandingCard } from '@/features/jobs/landing'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { appear, disappear } from '@/lib/motion'
import { useNow } from '@/lib/use-now'
import { useConnection, useKnownCapability } from '@/stores/connection'
import { ALL_PROJECTS, addFoundJobs, useJobs } from '@/stores/jobs'
import { useThreads } from '@/stores/threads'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const SEARCH_DELAY_MS = 250
const NO_IDS: readonly string[] = []

function Heading({ title }: { title: string }) {
  return (
    <Txt
      variant='label'
      weight='medium'
      tone='secondary'
      accessibilityRole='header'
      style={{ paddingHorizontal: 17, paddingTop: 20, paddingBottom: 6 }}
    >
      {title}
    </Txt>
  )
}

function AddMenu() {
  const theme = useTheme()
  const { t } = useLingui()
  const hasIssues = useKnownCapability(CAPABILITY_ISSUES)
  const actions: MenuAction[] = [
    { id: 'new', title: t`New job`, image: 'plus' },
    { id: 'list', title: t`Paste a list…`, image: 'list.bullet.clipboard' },
    ...(hasIssues ? [{ id: 'issues', title: t`From issues…`, image: 'smallcircle.filled.circle' as const }] : [])
  ]
  const run = (id: string) => {
    if (id === 'new') router.push('/new-job')
    if (id === 'list') router.push('/new-jobs')
    if (id === 'issues') router.navigate('/issues')
  }
  return (
    <MenuView
      title={t`Add jobs`}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
    >
      <View accessible accessibilityRole='button' accessibilityLabel={t`Add jobs`}>
        <GlassCircleFace icon='plus' />
      </View>
    </MenuView>
  )
}

// The matches the desktop finds in every job, its text included. What the phone knows shows before they come.
function useFoundIds(query: string, projectId: string | null) {
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [found, setFound] = useState<{ key: string; ids: string[] }>({ key: '', ids: [] })
  const text = query.trim()
  const key = `${projectId ?? ''}:${text}`
  useEffect(() => {
    if (text === '' || !connected) return
    let live = true
    const timer = setTimeout(() => {
      request({ type: 'searchJobs', text, ...(projectId !== null && { projectId }) }).then(
        ({ cards }) => {
          if (!live) return
          addFoundJobs(cards)
          setFound({ key, ids: cards.map((card) => card.id) })
        },
        () => undefined
      )
    }, SEARCH_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [text, projectId, key, connected])
  return { ids: found.key === key ? found.ids : NO_IDS, searching: connected && text !== '' && found.key !== key }
}

export default function JobsScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const now = useNow(30_000)
  const supported = useKnownCapability(CAPABILITY_JOBS)
  const statusKind = useConnection((state) => state.status.kind)
  const board = useJobs((state) => state.board)
  const cards = useJobs((state) => state.cards)
  const finished = useJobs((state) => state.finished)
  const omitted = useJobs((state) => state.omitted)
  const failure = useJobs((state) => state.error)
  const projects = useThreads((state) => state.projects)
  const needsYou = board?.counts.needsYou ?? 0
  const [chosen, setChosen] = useState<JobColumn | null>(null)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  // Once somebody has looked, the page stays where it was left.
  const [opened, setOpened] = useState<JobColumn | null>(null)
  if (board && opened === null) setOpened(needsYou > 0 ? 'waiting' : 'pending')
  const column = chosen ?? opened ?? 'pending'

  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects])
  const cardList = useMemo(() => Object.values(cards), [cards])
  const pages = finished[projectId ?? ALL_PROJECTS]
  const hasMore = pages?.hasMore ?? finished[ALL_PROJECTS]?.hasMore ?? false
  const counts = useMemo(
    () => columnCounts(board, cardList, { projectId, hasMore }),
    [board, cardList, projectId, hasMore]
  )
  const { ids, searching: asking } = useFoundIds(query, projectId)
  const found = useMemo(() => foundRows(cards, query, { ids, projectId }), [cards, query, ids, projectId])
  const total = projectId === null ? (board?.counts.finished ?? null) : null

  const choose = useCallback((next: JobColumn) => {
    void Haptics.selectionAsync()
    setChosen(next)
  }, [])

  if (!supported) return <Redirect href='/' />

  const refresh = async () => {
    setRefreshing(true)
    if (statusKind === 'offline') reconnectNow()
    await loadJobBoard()
    setRefreshing(false)
  }

  const closeSearch = () => {
    setQuery('')
    setSearching(false)
  }

  const projectOptions: FilterOption[] = (board?.projects ?? []).flatMap((project) => {
    const known = projectById.get(project.projectId)
    return known ? [{ id: known.id, label: known.name }] : []
  })
  const filter = (
    <View style={{ flexDirection: 'row', paddingHorizontal: 16 }}>
      <FilterMenu
        header={t`Filter jobs by project`}
        allLabel={t`All projects`}
        options={projectOptions}
        selectedId={projectId}
        onSelect={setProjectId}
      />
    </View>
  )

  const emptyText: Record<JobColumn, { title: string; message: string }> = {
    pending: { title: t`Nothing in Pending`, message: t`Add a job here. It waits until you queue or start it.` },
    waiting: { title: t`Nothing waits`, message: t`Queued jobs and jobs that need you show here.` },
    implementing: { title: t`Nothing runs`, message: t`Jobs that an agent works on show here.` },
    done: { title: t`Nothing is done yet`, message: t`Jobs that are ready to look at, and finished ones, show here.` }
  }

  const refreshControl = (
    <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.textSecondary} />
  )

  const renderCard = (row: Extract<BoardRow | FoundRow, { type: 'card' }>) => (
    <JobRow card={row.card} project={projectById.get(row.card.projectId ?? '')} />
  )

  const renderColumn = (shown: JobColumn) => {
    const rows = boardRows(cardList, shown, { projectId, finished: pages, total })
    const landing = (board?.projects ?? []).filter((one) => projectId === null || one.projectId === projectId)
    return (
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) =>
          item.type === 'heading' ? (
            <Heading title={`${groupLabel(t, item.group, item.wave)} · ${item.count}`} />
          ) : (
            renderCard(item)
          )
        }
        ListHeaderComponent={
          <View style={{ paddingTop: 4, paddingBottom: 4, gap: 10 }}>
            <OfflineBanner />
            {board?.away ? <AwayCard away={board.away} now={now} /> : null}
            {board ? <FactoryLine factory={board.factory} /> : null}
            {shown === 'done'
              ? landing.map((project) => (
                  <LandingCard
                    key={project.projectId}
                    project={project}
                    view={projectById.get(project.projectId)}
                    now={now}
                  />
                ))
              : null}
            {projectOptions.length > 1 || projectId !== null ? filter : null}
          </View>
        }
        ListEmptyComponent={
          <View style={{ height: 280 }}>
            <StateView title={emptyText[shown].title} message={emptyText[shown].message} />
          </View>
        }
        ListFooterComponent={
          omitted > 0 && shown !== 'done' && rows.length > 0 ? (
            <Txt variant='caption' tone='secondary' style={{ textAlign: 'center', padding: 18 }}>
              {t`${plural(omitted, { one: '# more job is on the computer. Search finds it.', other: '# more jobs are on the computer. Search finds them.' })}`}
            </Txt>
          ) : undefined
        }
        onEndReached={shown === 'done' ? () => void loadFinishedJobs(projectId) : undefined}
        onEndReachedThreshold={0.6}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        refreshControl={refreshControl}
      />
    )
  }

  const body = () => {
    if (!board)
      return failure ? (
        <StateView
          title={t`Could not load the jobs`}
          message={failure}
          action={{ label: t`Try again`, onPress: () => void refresh() }}
        />
      ) : (
        <StateView loading message={statusKind === 'offline' ? t`Waiting for the desktop…` : t`Loading the jobs…`} />
      )
    if (searching)
      return (
        <FlatList
          data={found}
          keyExtractor={(row) => row.key}
          keyboardShouldPersistTaps='handled'
          keyboardDismissMode='on-drag'
          automaticallyAdjustKeyboardInsets
          renderItem={({ item }) =>
            item.type === 'column' ? <Heading title={t(COLUMN_LABELS[item.column])} /> : renderCard(item)
          }
          ListHeaderComponent={<View style={{ paddingTop: 4, paddingBottom: 4 }}>{filter}</View>}
          ListEmptyComponent={
            <View style={{ height: 260 }}>
              {query.trim() === '' ? (
                <StateView message={t`Search the titles and texts of all jobs, finished ones included.`} />
              ) : asking ? (
                <StateView loading message={t`Searching…`} />
              ) : (
                <StateView title={t`No job matches`} message={t`Try another word.`} />
              )}
            </View>
          }
          contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        />
      )
    return <ColumnPager column={column} onChange={choose} renderColumn={renderColumn} />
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
              onChangeText={(text) => setQuery(text.slice(0, MAX_JOB_SEARCH_CHARS))}
              placeholder={t`Search jobs`}
              autoFocus
              style={{ flex: 1, height: 44, borderRadius: RADIUS }}
            />
            <GlassCircle icon='close' label={t`Close search`} onPress={closeSearch} />
          </Animated.View>
        ) : (
          <Animated.View key='title' entering={appear} exiting={disappear} style={StyleSheet.absoluteFill}>
            <PageHeader
              title={t`Jobs`}
              right={
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <GlassCircle icon='search' label={t`Search jobs`} onPress={() => setSearching(true)} />
                  <AddMenu />
                </View>
              }
            />
          </Animated.View>
        )}
      </View>
      {searching || !board ? null : (
        <View style={{ paddingTop: 10, paddingBottom: 8 }}>
          <ColumnTabs
            column={column}
            counts={counts}
            needsYou={
              projectId === null
                ? needsYou
                : cardList.filter((card) => card.group === 'needsYou' && card.projectId === projectId).length
            }
            onChoose={(next) => {
              if (next !== column) choose(next)
            }}
          />
        </View>
      )}
      <View style={{ flex: 1 }}>{body()}</View>
    </View>
  )
}
