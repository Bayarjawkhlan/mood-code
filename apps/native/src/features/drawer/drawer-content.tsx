import { useCallback, useMemo, useState } from 'react'

import { FlatList, Pressable, View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import {
  type BotView,
  CAPABILITY_BOTS,
  CAPABILITY_INBOX,
  CAPABILITY_ISSUES,
  CAPABILITY_JOBS,
  CAPABILITY_PULL_REQUESTS,
  CAPABILITY_SCHEDULES,
  CAPABILITY_SEARCH,
  CAPABILITY_SIMULATORS,
  type ProjectView
} from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { type Href, router } from 'expo-router'
import type { DrawerContentComponentProps } from 'expo-router/drawer'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Icon, type IconName } from '@/components/icon'
import { SearchField } from '@/components/search-field'
import { useConnectionLabel } from '@/components/status-capsule'
import { Txt } from '@/components/text'
import { setSettings } from '@/connection/session'
import {
  BotsHeadingRow,
  DrawerBotRow,
  DrawerProjectRow,
  DrawerThreadRow,
  FoldHeadingRow,
  HiddenProjectRow,
  MessagesRow,
  PageRow
} from '@/features/drawer/drawer-row'
import { NewMenu } from '@/features/drawer/new-menu'
import { type DrawerPage, type DrawerRow, drawerRowKey, drawerRows, toggleFolded } from '@/features/drawer/rows'
import { badgeText } from '@/features/inbox/utils'
import { environmentNames } from '@/features/threads/utils'
import { openBot, openThread } from '@/lib/open-thread'
import { useNow } from '@/lib/use-now'
import { useBots } from '@/stores/bots'
import { useActiveDesktop, useConnection, useKnownCapability } from '@/stores/connection'
import { useInbox } from '@/stores/inbox'
import { useJobs } from '@/stores/jobs'
import { isOnBotPage, useThreads } from '@/stores/threads'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const PAGES: Record<DrawerPage, { title: MessageDescriptor; icon: IconName; href: Href }> = {
  inbox: { title: msg`Inbox`, icon: 'inbox', href: '/inbox' },
  threads: { title: msg`Threads`, icon: 'threads', href: '/threads' },
  jobs: { title: msg`Jobs`, icon: 'jobs', href: '/jobs' },
  schedules: { title: msg`Automations`, icon: 'automation', href: '/schedules' },
  pulls: { title: msg`Pull requests`, icon: 'pullRequest', href: '/pulls' },
  issues: { title: msg`Issues`, icon: 'issue', href: '/issues' },
  simulators: { title: msg`Simulators`, icon: 'simulator', href: '/simulators' }
}

const NO_BOTS: readonly BotView[] = []

const HEADINGS = { pinned: msg`Pinned`, projects: msg`Projects`, loose: msg`No project` }

function FooterButton({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.5 : 1
      })}
    >
      <Icon name={icon} size={20} color={theme.text} />
    </Pressable>
  )
}

function Heading({ title }: { title: string }) {
  return (
    <Txt
      variant='label'
      weight='medium'
      tone='secondary'
      accessibilityRole='header'
      style={{ paddingHorizontal: 18, paddingTop: 20, paddingBottom: 6 }}
    >
      {title}
    </Txt>
  )
}

export function DrawerContent({ state, navigation }: DrawerContentComponentProps) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const now = useNow(30_000)
  const hasInbox = useKnownCapability(CAPABILITY_INBOX)
  const hasBots = useKnownCapability(CAPABILITY_BOTS)
  const hasSchedules = useKnownCapability(CAPABILITY_SCHEDULES)
  const hasPulls = useKnownCapability(CAPABILITY_PULL_REQUESTS)
  const hasJobs = useKnownCapability(CAPABILITY_JOBS)
  const hasIssues = useKnownCapability(CAPABILITY_ISSUES)
  const hasSimulators = useKnownCapability(CAPABILITY_SIMULATORS)
  const canSearchMessages = useKnownCapability(CAPABILITY_SEARCH)
  const desktopName = useActiveDesktop()?.machineName
  const connection = useConnectionLabel()
  const sorting = useConnection((store) => store.settings.threadSorting)
  const settledSection = useConnection((store) => store.settings.settledSection)
  const foldedProjects = useConnection((store) => store.settings.foldedProjects)
  const botsFolded = useConnection((store) => store.settings.botsFolded)
  const bots = useBots((store) => store.bots) ?? NO_BOTS
  const inboxBadge = useInbox((store) => badgeText(store.inbox?.count ?? 0))
  const jobsBadge = useJobs((store) => badgeText(store.board?.counts.needsYou ?? 0))
  const threads = useThreads((store) => store.threads)
  const projects = useThreads((store) => store.projects)
  const loaded = useThreads((store) => store.loaded)
  const [query, setQuery] = useState('')
  const [settledOpen, setSettledOpen] = useState(settledSection === 'expanded')
  const [hiddenOpen, setHiddenOpen] = useState(false)

  const route = state.routes[state.index]
  const params: { threadId?: string; botId?: string } = route?.params ?? {}
  const openThreadId = route?.name === 'thread/[threadId]' ? params.threadId : undefined
  const openThreadOf = threads[openThreadId ?? '']
  const openBotId =
    route?.name === 'bot/[botId]'
      ? params.botId
      : openThreadOf && isOnBotPage(openThreadOf)
        ? openThreadOf.bot?.botId
        : undefined

  const rows = useMemo(() => {
    const shown: Record<DrawerPage, boolean> = {
      inbox: hasInbox,
      threads: true,
      jobs: hasJobs,
      schedules: hasSchedules,
      pulls: hasPulls,
      issues: hasIssues,
      simulators: hasSimulators
    }
    const pages = (['inbox', 'threads', 'jobs', 'schedules', 'pulls', 'issues', 'simulators'] as const).filter(
      (page) => shown[page]
    )
    const hideSettled = settledSection === 'hidden'
    return drawerRows({
      pages,
      bots: hasBots ? bots : NO_BOTS,
      botsFolded,
      projects,
      threads,
      query,
      sorting,
      foldedProjects,
      settledOpen,
      hideSettled,
      hiddenOpen,
      canSearchMessages
    })
  }, [
    hasBots,
    bots,
    botsFolded,
    hasInbox,
    hasJobs,
    hasIssues,
    hasSimulators,
    hasSchedules,
    hasPulls,
    projects,
    threads,
    query,
    sorting,
    foldedProjects,
    settledOpen,
    settledSection,
    hiddenOpen,
    canSearchMessages
  ])
  const showEnvironments = useMemo(() => environmentNames(projects).length > 1, [projects])
  const projectTitle = (project: ProjectView) =>
    showEnvironments && project.environmentName ? `${project.name} · ${project.environmentName}` : project.name

  const leave = useCallback(
    (go: () => void) => {
      setQuery('')
      navigation.closeDrawer()
      go()
    },
    [navigation]
  )
  const choosePage = (page: DrawerPage) => leave(() => router.navigate(PAGES[page].href))
  const chooseThread = useCallback((threadId: string) => leave(() => openThread(threadId)), [leave])
  const chooseBot = useCallback((botId: string) => leave(() => openBot(botId)), [leave])
  const openProject = (projectId: string) =>
    leave(() => router.push({ pathname: '/project/[projectId]', params: { projectId } }))
  const toggleBots = () => {
    void Haptics.selectionAsync()
    setSettings({ botsFolded: !botsFolded })
  }
  const toggleProject = useCallback((projectId: string) => {
    void Haptics.selectionAsync()
    const { settings } = useConnection.getState()
    setSettings({ foldedProjects: toggleFolded(settings.foldedProjects, projectId) })
  }, [])

  const renderRow = ({ item }: { item: DrawerRow }) => {
    switch (item.type) {
      case 'page': {
        const page = PAGES[item.page]
        return (
          <PageRow
            icon={page.icon}
            title={t(page.title)}
            badge={item.page === 'inbox' ? inboxBadge : item.page === 'jobs' ? jobsBadge : null}
            selected={route?.name === item.page}
            onPress={() => choosePage(item.page)}
          />
        )
      }
      case 'heading':
        return <Heading title={t(HEADINGS[item.heading])} />
      case 'botsHeading':
        return (
          <BotsHeadingRow
            count={item.count}
            needsYou={item.needsYou}
            ring={item.ring}
            open={item.open}
            onToggle={toggleBots}
          />
        )
      case 'bot':
        return <DrawerBotRow bot={item.bot} now={now} selected={item.bot.id === openBotId} onOpen={chooseBot} />
      case 'project':
        return (
          <DrawerProjectRow
            project={item.project}
            title={projectTitle(item.project)}
            count={item.count}
            ring={item.ring}
            open={item.open}
            onToggle={toggleProject}
            onLeave={leave}
          />
        )
      case 'thread':
      case 'pinned':
      case 'settled':
        return (
          <DrawerThreadRow
            thread={item.thread}
            now={now}
            nested={item.type === 'thread' && item.nested}
            settled={item.type === 'settled'}
            selected={item.thread.id === openThreadId}
            project={item.type === 'pinned' ? item.project : undefined}
            onOpen={chooseThread}
          />
        )
      case 'settledHeading':
        return (
          <FoldHeadingRow
            kind='settled'
            count={item.count}
            open={item.open}
            onToggle={() => setSettledOpen((open) => !open)}
          />
        )
      case 'hiddenHeading':
        return (
          <FoldHeadingRow
            kind='hidden'
            count={item.count}
            open={item.open}
            onToggle={() => setHiddenOpen((open) => !open)}
          />
        )
      case 'hiddenProject':
        return <HiddenProjectRow project={item.project} title={projectTitle(item.project)} onOpen={openProject} />
      case 'messages':
        return (
          <MessagesRow
            query={query.trim()}
            onPress={() => leave(() => router.push({ pathname: '/search', params: { query: query.trim() } }))}
          />
        )
      case 'noMatch':
        return (
          <Txt variant='meta' tone='secondary' style={{ paddingHorizontal: 24, paddingTop: 24, textAlign: 'center' }}>
            {loaded
              ? hasBots
                ? t`No bot, project or thread matches.`
                : t`No project or thread matches.`
              : t`Loading threads…`}
          </Txt>
        )
    }
  }

  const machine = desktopName ?? t`This computer`

  return (
    <View style={{ flex: 1, backgroundColor: theme.rail, paddingTop: insets.top + 8 }}>
      <View style={{ paddingHorizontal: 12, gap: 8, paddingBottom: 8 }}>
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder={hasBots ? t`Search bots, projects, threads` : t`Search projects and threads`}
          style={{ height: 44 }}
        />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable
            onPress={() => leave(() => router.push('/new-thread'))}
            accessibilityRole='button'
            accessibilityLabel={t`New thread`}
            style={({ pressed }) => ({
              flex: 1,
              height: 44,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              borderRadius: RADIUS,
              backgroundColor: theme.text,
              opacity: pressed ? 0.75 : 1
            })}
          >
            <Icon name='compose' size={17} color={theme.background} />
            <Txt variant='meta' weight='medium' color={theme.background}>
              {t`New thread`}
            </Txt>
          </Pressable>
          <NewMenu onLeave={leave} />
        </View>
      </View>
      <FlatList
        data={rows}
        keyExtractor={drawerRowKey}
        renderItem={renderRow}
        extraData={openBotId ?? openThreadId ?? route?.name}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingBottom: 16 }}
      />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: 18,
          paddingRight: 8,
          paddingTop: 6,
          paddingBottom: Math.max(insets.bottom - 8, 8),
          borderTopWidth: HAIRLINE,
          borderTopColor: theme.line
        }}
      >
        <Pressable
          onPress={() => leave(() => router.push('/settings/environments', { withAnchor: true }))}
          accessibilityRole='button'
          accessibilityLabel={`${machine}, ${connection.label}`}
          accessibilityHint={t`Opens Environments`}
          style={({ pressed }) => ({ flex: 1, minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
        >
          <Txt variant='meta' weight='medium' numberOfLines={1}>
            {machine}
          </Txt>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: connection.color }} />
            <Txt variant='caption' tone='secondary' numberOfLines={1}>
              {connection.label}
            </Txt>
          </View>
        </Pressable>
        <FooterButton
          icon='chart'
          label={t`Usage`}
          onPress={() => leave(() => router.push('/settings/usage', { withAnchor: true }))}
        />
        <FooterButton icon='settings' label={t`Settings`} onPress={() => leave(() => router.push('/settings'))} />
      </View>
    </View>
  )
}
