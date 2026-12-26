import { useEffect, useRef, useState } from 'react'

import { Keyboard, Pressable, RefreshControl, ScrollView, type ScrollViewInstance, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { type BotHomeView, type BotView, CAPABILITY_BOTS } from '@mood-code/protocol'
import { Redirect, useLocalSearchParams, useRoute } from 'expo-router'
import { useNavigationState } from 'expo-router/react-navigation'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { BotFace } from '@/components/bot-face'
import { Icon } from '@/components/icon'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { reconnectNow } from '@/connection/session'
import { loadBotHome } from '@/connection/sync'
import { messageBot } from '@/features/bots/actions'
import { Board } from '@/features/bots/board'
import { BotMenu } from '@/features/bots/bot-menu'
import { Channels } from '@/features/bots/channels'
import { Chats } from '@/features/bots/chats'
import { BOT_STATUS, accessLabel } from '@/features/bots/labels'
import { Banner, Fact, SectionTitle } from '@/features/bots/parts'
import { Suggestions } from '@/features/bots/suggestions'
import { Triggers } from '@/features/bots/triggers'
import { useWatchedHome } from '@/features/bots/use-home'
import { botThreads, isHomeEmpty, splitTriggers } from '@/features/bots/utils'
import { Waiting } from '@/features/bots/waiting'
import { DrawerButton } from '@/features/drawer/drawer-button'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { useKeyboardVisible } from '@/lib/use-keyboard-visible'
import { useNow } from '@/lib/use-now'
import { useBot, useBots } from '@/stores/bots'
import { useActiveDesktop, useConnection, useKnownCapability } from '@/stores/connection'
import { useThreads } from '@/stores/threads'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const SUBMIT_REACH = 120
const FADE = 28

function MessageButton({ bot }: { bot: BotView }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [opening, setOpening] = useState(false)
  const { name } = bot

  const open = async () => {
    setOpening(true)
    await messageBot(bot.id)
    setOpening(false)
  }

  return (
    <Pressable
      onPress={() => void open()}
      disabled={opening}
      accessibilityRole='button'
      style={({ pressed }) => ({
        minHeight: 50,
        paddingHorizontal: 18,
        paddingVertical: 10,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 9,
        borderRadius: RADIUS,
        backgroundColor: theme.text,
        opacity: pressed ? 0.75 : 1
      })}
    >
      <Icon name='bubble' size={17} color={theme.background} />
      <Txt
        maxFontSizeMultiplier={1.4}
        weight='medium'
        color={theme.background}
        numberOfLines={1}
        style={{ flexShrink: 1 }}
      >
        {t`Message ${name}`}
      </Txt>
    </Pressable>
  )
}

function About({ home }: { home: BotHomeView }) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <View>
      <SectionTitle title={t`About`} />
      <View
        style={{
          marginHorizontal: 17,
          padding: 14,
          gap: 12,
          borderRadius: RADIUS,
          borderWidth: HAIRLINE,
          borderColor: theme.line,
          backgroundColor: theme.surfaceGroup
        }}
      >
        {home.purpose ? <Fact label={t`What it does`}>{home.purpose}</Fact> : null}
        <Fact label={t`Agent`}>{home.model ? `${home.agent} · ${home.model}` : home.agent}</Fact>
        <Fact label={t`Your access`}>{accessLabel(t, home.accessOwner)}</Fact>
        <Fact label={t`Others’ access, at most`}>{accessLabel(t, home.accessOthers)}</Fact>
        {home.projects.length > 0 ? <Fact label={t`Projects`}>{home.projects.join(', ')}</Fact> : null}
      </View>
    </View>
  )
}

function Flags({ bot }: { bot: BotView }) {
  const { t } = useLingui()
  const { name } = bot
  if (!bot.folderGone && !bot.agentMissing && !bot.paused) return null
  return (
    <View style={{ paddingHorizontal: 17, paddingTop: 14, gap: 10 }}>
      {bot.folderGone ? (
        <Banner icon='warning'>
          {t`${name}’s folder is gone, so it works without its soul, memory and skills. Find or replace it on the computer.`}
        </Banner>
      ) : null}
      {bot.agentMissing ? (
        <Banner icon='warning'>
          {t`${name}’s agent is not set up or is turned off. Choose another one on the computer.`}
        </Banner>
      ) : null}
      {bot.paused ? (
        <Banner icon='info'>{t`Paused. No trigger starts, and work that already runs goes on.`}</Banner>
      ) : null}
    </View>
  )
}

function EmptyBot({ bot, home }: { bot: BotView; home: BotHomeView }) {
  const { t } = useLingui()
  const { name } = bot
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: 36, paddingTop: 48, paddingBottom: 20, gap: 10 }}>
      <BotFace face={bot.face} size={72} />
      <Txt variant='stateTitle' weight='semibold' style={{ textAlign: 'center' }}>
        {t`Nothing here yet`}
      </Txt>
      <Txt tone='secondary' style={{ textAlign: 'center' }}>
        {home.purpose
          ? t`Send ${name} its first message. Its chats, longer work and triggers then show here.`
          : t`Tell ${name} what to look after. Its chats, longer work and triggers then show here.`}
      </Txt>
    </View>
  )
}

export default function BotRoute() {
  const { botId } = useLocalSearchParams<{ botId: string }>()
  return <BotScreen key={botId} botId={botId} />
}

function BotScreen({ botId }: { botId: string }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { t } = useLingui()
  const { key: routeKey } = useRoute()
  // The drawer keeps this screen mounted behind its other pages.
  const shown = useNavigationState((state) => state.routes[state.index]?.key === routeKey)
  const now = useNow(30_000)
  const keyboard = useKeyboardVisible()
  const supported = useKnownCapability(CAPABILITY_BOTS)
  const desktop = useActiveDesktop()
  const statusKind = useConnection((state) => state.status.kind)
  const bot = useBot(botId)
  const loaded = useBots((state) => state.bots !== null)
  const failure = useBots((state) => state.homeErrors[botId])
  const threads = useThreads((state) => state.threads)
  const home = useWatchedHome(botId, shown)
  const [desktopId] = useState(desktop?.id)
  const [refreshing, setRefreshing] = useState(false)
  const [barHeight, setBarHeight] = useState(50)
  const scroll = useRef<ScrollViewInstance>(null)
  const offset = useRef(0)

  // iOS scrolls only the caret above the keyboard, which leaves an answer's Submit button behind it.
  useEffect(() => {
    if (!keyboard || !shown) return
    const listener = Keyboard.addListener('keyboardDidShow', () => {
      listener.remove()
      scroll.current?.scrollTo({ y: offset.current + SUBMIT_REACH })
    })
    return () => listener.remove()
  }, [keyboard, shown])

  if (desktop?.id !== desktopId || !supported) return <Redirect href='/' />

  const refresh = async () => {
    setRefreshing(true)
    if (statusKind === 'offline') reconnectNow()
    await loadBotHome(botId)
    setRefreshing(false)
  }

  const body = () => {
    if (!bot)
      return loaded ? (
        <StateView title={t`This bot is gone`} message={t`It was deleted on the computer.`} />
      ) : (
        <StateView loading message={statusKind === 'offline' ? t`Waiting for the desktop…` : t`Loading the bot…`} />
      )
    if (!home)
      return failure ? (
        <StateView
          title={t`Could not load this bot`}
          message={failure}
          action={{ label: t`Try again`, onPress: () => void refresh() }}
        />
      ) : (
        <StateView loading message={statusKind === 'offline' ? t`Waiting for the desktop…` : t`Loading the bot…`} />
      )
    const { proposals, triggers } = splitTriggers(home.triggers)
    const { active, settled } = botThreads(threads, botId)
    const isEmpty = isHomeEmpty(home) && active.length + settled.length === 0
    return (
      <>
        <Flags bot={bot} />
        {isEmpty ? <EmptyBot bot={bot} home={home} /> : null}
        <Waiting botId={botId} waiting={home.waiting} proposals={proposals} />
        <Suggestions botId={botId} suggestions={home.suggestions} />
        <Chats botId={botId} now={now} />
        <Board botId={botId} board={home.board} doneOmitted={home.doneOmitted} now={now} />
        <Triggers botId={botId} triggers={triggers} paused={bot.paused} now={now} />
        <Channels channels={home.channels} lastLook={home.lastLook} looksEveryHours={home.looksEveryHours} now={now} />
        <About home={home} />
      </>
    )
  }

  const hasBar = bot !== undefined && !keyboard
  const barBottom = Math.max(insets.bottom, 12) + 8
  const status = bot ? t(bot.paused ? BOT_STATUS.snoozed : BOT_STATUS[bot.ring]) : null

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <ScrollView
        ref={scroll}
        scrollEventThrottle={16}
        onScroll={(event) => {
          offset.current = event.nativeEvent.contentOffset.y
        }}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='interactive'
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: headerInset,
          paddingBottom: barBottom + barHeight + FADE
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={theme.textSecondary}
            progressViewOffset={headerInset}
          />
        }
      >
        <OfflineBanner />
        {body()}
      </ScrollView>
      {hasBar ? (
        <>
          <View
            pointerEvents='none'
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: barBottom + barHeight + FADE,
              experimental_backgroundImage: `linear-gradient(to bottom, ${theme.background}00 0px, ${theme.background} ${FADE}px)`
            }}
          />
          <View
            onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}
            style={{ position: 'absolute', left: 13, right: 13, bottom: barBottom }}
          >
            <MessageButton bot={bot} />
          </View>
        </>
      ) : null}
      <ScreenHeader
        title={bot?.name ?? t`Bot`}
        subtitle={[status, desktop?.machineName].filter(Boolean).join(' · ')}
        left={<DrawerButton />}
        leading={bot ? <BotFace face={bot.face} size={32} /> : undefined}
        right={bot ? <BotMenu bot={bot} /> : undefined}
      />
    </View>
  )
}
