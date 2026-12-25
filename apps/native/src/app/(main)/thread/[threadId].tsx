import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Alert, KeyboardAvoidingView, View } from 'react-native'

import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import {
  CAPABILITY_COMPOSER,
  CAPABILITY_GIT,
  CAPABILITY_PROMPT_IMAGES,
  type ComposerTarget,
  type RewoundPrompt
} from '@mood-code/protocol'
import { Redirect, router, useLocalSearchParams, useRoute } from 'expo-router'
import { useNavigationState } from 'expo-router/react-navigation'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { BotFace } from '@/components/bot-face'
import { GlassCircle } from '@/components/glass'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { errorMessage, rememberLastThread, request } from '@/connection/session'
import { loadSuggestions, unwatchThread, watchThread } from '@/connection/sync'
import { chatTitle } from '@/features/bots/labels'
import { LookFooter } from '@/features/bots/look-footer'
import { ThreadAsked } from '@/features/bots/thread-asked'
import { ApprovalCard } from '@/features/chat/approval-card'
import { Composer, type ComposerHandle } from '@/features/chat/composer'
import { showPromptActions } from '@/features/chat/prompt-actions'
import { rewoundDraft } from '@/features/chat/prompt-options'
import { QuestionCard } from '@/features/chat/question-card'
import { QueueList } from '@/features/chat/queue-list'
import { SUBAGENTS_PILL_SPACE, SubagentsPill } from '@/features/chat/subagents-pill'
import { type TranscriptHandle, TranscriptList } from '@/features/chat/transcript-list'
import type { UserItem } from '@/features/chat/utils'
import { DrawerButton } from '@/features/drawer/drawer-button'
import { GitMenu } from '@/features/git/git-menu'
import { JobAsked } from '@/features/jobs/asked'
import { JobBar } from '@/features/jobs/job-bar'
import { useJobDetail } from '@/features/jobs/use-job'
import { OfflineBanner } from '@/features/pairing/offline-banner'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { markOpenedRead } from '@/features/threads/thread-actions'
import { ThreadControls } from '@/features/threads/thread-controls'
import { ThreadMenu } from '@/features/threads/thread-menu'
import { runningSubagents } from '@/features/threads/utils'
import { showActions } from '@/lib/action-sheet'
import { openBot } from '@/lib/open-thread'
import { type PickedImage, promptImages } from '@/lib/pick-images'
import { useKeyboardVisible } from '@/lib/use-keyboard-visible'
import { i18n } from '@/locales/i18n'
import { useBot } from '@/stores/bots'
import { setSuggestions, useQueue, useSuggestions } from '@/stores/composer'
import { useActiveDesktop, useCapability, useConnection } from '@/stores/connection'
import { draftOf, keepDraft } from '@/stores/drafts'
import { useJobOfThread } from '@/stores/jobs'
import { isOnBotPage, useProject, useThread, useThreads } from '@/stores/threads'
import { useDetail } from '@/stores/transcripts'
import { useTheme } from '@/theme/use-theme'

// The chat fades out over this height above the composer and its rows.
const FADE = 28

async function openTerminalMenu(projectId: string, projectName: string | undefined) {
  let terminals: { terminalId: string; title: string }[] = []
  try {
    terminals = (await request({ type: 'terminalList', projectId })).terminals
  } catch (error) {
    Alert.alert(i18n._(msg`Terminals unavailable`), errorMessage(error))
    return
  }
  const show = (terminalId: string, title: string) =>
    router.push({ pathname: '/terminal/[terminalId]', params: { terminalId, title, projectName: projectName ?? '' } })
  const openExisting = async (terminalId: string, title: string) => {
    if (await confirmIdentity(i18n._(msg`Open a terminal`))) show(terminalId, title)
  }
  const count = terminals.length + 1
  const openNew = async () => {
    if (!(await confirmIdentity(i18n._(msg`Open a terminal`)))) return
    try {
      const { terminalId } = await request({ type: 'terminalOpen', projectId, cols: 48, rows: 24 })
      show(terminalId, i18n._(msg`Terminal ${count}`))
    } catch (error) {
      Alert.alert(i18n._(msg`Could not open a terminal`), errorMessage(error))
    }
  }
  const message =
    terminals.length > 0
      ? projectName
        ? i18n._(msg`Shells running in ${projectName}`)
        : i18n._(msg`Shells running in this project`)
      : projectName
        ? i18n._(msg`No shells are open for ${projectName} yet.`)
        : i18n._(msg`No shells are open for this project yet.`)
  showActions(
    i18n._(msg`Terminal`),
    [
      ...terminals.map((terminal) => ({
        label: terminal.title,
        onPress: () => void openExisting(terminal.terminalId, terminal.title)
      })),
      { label: i18n._(msg`Open new terminal`), onPress: () => void openNew() }
    ],
    message
  )
}

// The drawer keeps one thread route and changes its params, so the key gives each thread its own draft and scroll.
export default function ThreadRoute() {
  const { threadId } = useLocalSearchParams<{ threadId: string }>()
  return <ThreadScreen key={threadId} threadId={threadId} />
}

function ThreadScreen({ threadId }: { threadId: string }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { t } = useLingui()
  const { key: routeKey } = useRoute()
  // The drawer keeps this screen mounted behind its other pages. Focus would also be lost to a screen pushed on top,
  // and the thread stays watched under one.
  const shown = useNavigationState((state) => state.routes[state.index]?.key === routeKey)
  const thread = useThread(threadId)
  const project = useProject(thread?.projectId)
  const detail = useDetail(threadId)
  const bot = useBot(thread?.bot?.botId)
  const desktop = useActiveDesktop()
  const job = useJobOfThread(threadId)
  const isForOther = job?.tags.some(({ kind }) => kind === 'askedBy' || kind === 'textBy') === true
  const jobDetail = useJobDetail(shown && isForOther ? job?.id : undefined)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const canTerminal = useCapability('terminal.v1')
  const canFiles = useCapability('files.v1')
  const canAttach = useCapability(CAPABILITY_PROMPT_IMAGES)
  const canGit = useCapability(CAPABILITY_GIT)
  const canCompose = useCapability(CAPABILITY_COMPOSER)
  const queue = useQueue(threadId)
  const suggestions = useSuggestions(threadId)
  const keyboard = useKeyboardVisible()
  const transcript = useRef<TranscriptHandle>(null)
  const composer = useRef<ComposerHandle>(null)
  const [barHeight, setBarHeight] = useState(0)
  const [composerHeight, setComposerHeight] = useState(48)
  const [desktopId] = useState(desktop?.id)

  useEffect(() => {
    if (!shown) return
    watchThread(threadId)
    rememberLastThread(threadId)
    return () => unwatchThread(threadId)
  }, [threadId, shown])

  useEffect(() => {
    if (thread?.unread && shown) markOpenedRead(threadId)
  }, [thread?.unread, threadId, shown])

  const running = thread?.status === 'running'
  const idle = thread?.status === 'idle'

  // The agent's guess is about the turn that ended last, so a running turn makes the old ones stale.
  useEffect(() => {
    if (running) setSuggestions(threadId, [])
    else if (idle && shown && connected) void loadSuggestions(threadId)
  }, [threadId, running, idle, shown, connected])

  const target = useMemo(
    (): ComposerTarget | undefined => (canCompose ? { type: 'thread', threadId } : undefined),
    [canCompose, threadId]
  )

  const holdPrompt = useCallback(
    (item: UserItem) => {
      const current = useThreads.getState().threads[threadId]
      if (!current) return
      // The answer can come after this screen is gone; the kept draft then holds the prompt.
      const takeBack = (prompt: RewoundPrompt) => {
        const draft = rewoundDraft(prompt, draftOf(threadId))
        keepDraft(threadId, draft)
        composer.current?.restore(draft)
        transcript.current?.showLatest()
      }
      showPromptActions(current, item, takeBack)
    },
    [threadId]
  )

  // The thread belongs to the desktop it was opened on; after a switch it would stay empty.
  if (desktop?.id !== desktopId) return <Redirect href='/' />

  const subagents = runningSubagents(thread)
  // A schedule run has only what the desktop's run card has: the chat and its composer.
  const isRun = thread?.scheduleId !== undefined
  const place = isRun ? t`Automation run` : project?.name
  const onBotPage = thread !== undefined && isOnBotPage(thread)
  const botId = onBotPage ? thread.bot?.botId : undefined
  const isLook = thread?.bot?.role === 'look'
  const botName = bot?.name ?? t`Bot`
  const title = onBotPage ? botName : (thread?.title ?? t`Thread`)
  const subtitle = [onBotPage ? chatTitle(t, thread) : place, onBotPage ? null : bot?.name, desktop?.machineName]
    .filter(Boolean)
    .join(' · ')
  const asked = thread?.bot ? (
    <ThreadAsked threadId={threadId} />
  ) : jobDetail || job?.askedBy ? (
    <JobAsked askedBy={jobDetail?.askedBy ?? job?.askedBy ?? null} textBy={jobDetail?.textBy ?? null} />
  ) : undefined
  const projectId = isRun ? null : (thread?.projectId ?? null)
  const showGit = projectId !== null && canGit && thread !== undefined && !thread.environmentName
  const composerBottom = keyboard ? 8 : Math.max(insets.bottom, 12) + 8
  const composerSpace = (keyboard ? 0 : insets.bottom) + composerHeight + 44 + (subagents ? SUBAGENTS_PILL_SPACE : 0)

  const send = (text: string, images: PickedImage[]) => {
    transcript.current?.showLatest()
    return request({
      type: 'sendPrompt',
      threadId,
      text,
      ...(images.length > 0 ? { images: promptImages(images) } : {})
    })
  }

  return (
    <KeyboardAvoidingView
      behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.background }}
    >
      <View style={{ flex: 1 }}>
        <TranscriptList
          ref={transcript}
          threadId={threadId}
          subThreadId={null}
          running={running}
          since={thread?.turnStartedAt ?? null}
          bottomSpace={composerSpace}
          topSpace={job ? barHeight : 0}
          onHoldPrompt={holdPrompt}
        >
          {detail.questions.map((question) => (
            <QuestionCard key={question.requestId} threadId={threadId} question={question} asked={asked} />
          ))}
          {detail.approvals.map((approval) => (
            <ApprovalCard
              key={approval.requestId}
              threadId={threadId}
              approval={approval}
              canAllowThread={thread?.bot?.role !== 'chat'}
              asked={asked}
            />
          ))}
        </TranscriptList>
        <View
          pointerEvents='none'
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: composerBottom + composerHeight + FADE,
            experimental_backgroundImage: `linear-gradient(to bottom, ${theme.background}00 0px, ${theme.background} ${FADE}px)`
          }}
        />
        <View
          onLayout={(event) => setComposerHeight(event.nativeEvent.layout.height)}
          style={{
            position: 'absolute',
            left: 13,
            right: 13,
            bottom: composerBottom
          }}
        >
          <View
            pointerEvents='box-none'
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: '100%',
              paddingBottom: 10,
              alignItems: 'center'
            }}
          >
            {subagents ? (
              <SubagentsPill counts={subagents} onPress={() => transcript.current?.showSubagents()} />
            ) : null}
          </View>
          <OfflineBanner style={{ marginHorizontal: 0, marginTop: 0, marginBottom: 10 }} />
          {queue && queue.length > 0 ? <QueueList threadId={threadId} queue={queue} running={running} /> : null}
          {isLook ? (
            <LookFooter threadId={threadId} running={running} />
          ) : (
            <Composer
              ref={composer}
              threadId={threadId}
              target={target}
              menuTop={headerInset}
              suggestions={idle && !queue?.length ? suggestions : undefined}
              controls={thread ? <ThreadControls thread={thread} running={running} /> : undefined}
              placeholder={onBotPage ? t`Message ${botName}` : t`Ask anything…`}
              inputLabel={t`Message`}
              sendLabel={running ? t`Queue message` : t`Send`}
              failedTitle={t`Not sent`}
              disabled={!connected}
              canAttach={canAttach}
              running={running}
              queued={queue ? 0 : detail.queued}
              onSend={send}
              onStop={() => request({ type: 'interrupt', threadId })}
            />
          )}
        </View>
        {job ? <JobBar card={job} detail={jobDetail} top={headerInset} onHeight={setBarHeight} /> : null}
        <ScreenHeader
          title={title}
          subtitle={subtitle}
          left={
            botId === undefined ? (
              <DrawerButton />
            ) : (
              <GlassCircle icon='chevronLeft' label={t`Back to ${botName}`} onPress={() => openBot(botId)} />
            )
          }
          leading={onBotPage && bot ? <BotFace face={bot.face} size={32} /> : undefined}
          right={
            thread ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {showGit ? <GitMenu thread={thread} running={running} /> : null}
                {projectId !== null && canFiles ? (
                  <GlassCircle
                    icon='folder'
                    label={t`Files`}
                    onPress={() => router.push({ pathname: '/thread/[threadId]/files', params: { threadId } })}
                  />
                ) : null}
                <ThreadMenu
                  thread={thread}
                  onTerminals={
                    projectId !== null && canTerminal ? () => void openTerminalMenu(projectId, project?.name) : null
                  }
                />
              </View>
            ) : undefined
          }
        />
      </View>
    </KeyboardAvoidingView>
  )
}
