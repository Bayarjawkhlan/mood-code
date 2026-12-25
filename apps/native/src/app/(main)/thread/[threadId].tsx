import { useEffect, useRef, useState } from 'react'

import { Alert, KeyboardAvoidingView, View } from 'react-native'

import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_GIT, CAPABILITY_PROMPT_IMAGES } from '@mood-code/protocol'
import { Redirect, router, useLocalSearchParams, useRoute } from 'expo-router'
import { useNavigationState } from 'expo-router/react-navigation'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCapsule } from '@/components/glass'
import { ScreenHeader } from '@/components/screen-header'
import { errorMessage, rememberLastThread, request } from '@/connection/session'
import { unwatchThread, watchThread } from '@/connection/sync'
import { ApprovalCard } from '@/features/chat/approval-card'
import { Composer } from '@/features/chat/composer'
import { QuestionCard } from '@/features/chat/question-card'
import { SUBAGENTS_PILL_SPACE, SubagentsPill } from '@/features/chat/subagents-pill'
import { type TranscriptHandle, TranscriptList } from '@/features/chat/transcript-list'
import { DrawerButton } from '@/features/drawer/drawer-button'
import { GitMenu } from '@/features/git/git-menu'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { EnvironmentMenu } from '@/features/threads/environment-menu'
import { markOpenedRead } from '@/features/threads/thread-actions'
import { runningSubagents } from '@/features/threads/utils'
import { showActions } from '@/lib/action-sheet'
import { type PickedImage, promptImages } from '@/lib/pick-images'
import { useKeyboardVisible } from '@/lib/use-keyboard-visible'
import { i18n } from '@/locales/i18n'
import { useActiveDesktop, useCapability, useConnection } from '@/stores/connection'
import { useProject, useThread } from '@/stores/threads'
import { useDetail } from '@/stores/transcripts'
import { useTheme } from '@/theme/use-theme'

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
  const { t } = useLingui()
  const { key: routeKey } = useRoute()
  // The drawer keeps this screen mounted behind its other pages. Focus would also be lost to a screen pushed on top,
  // and the thread stays watched under one.
  const shown = useNavigationState((state) => state.routes[state.index]?.key === routeKey)
  const thread = useThread(threadId)
  const project = useProject(thread?.projectId)
  const detail = useDetail(threadId)
  const desktop = useActiveDesktop()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const canTerminal = useCapability('terminal.v1')
  const canFiles = useCapability('files.v1')
  const canAttach = useCapability(CAPABILITY_PROMPT_IMAGES)
  const canGit = useCapability(CAPABILITY_GIT)
  const keyboard = useKeyboardVisible()
  const transcript = useRef<TranscriptHandle>(null)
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

  // The thread belongs to the desktop it was opened on; after a switch it would stay empty.
  if (desktop?.id !== desktopId) return <Redirect href='/' />

  const running = thread?.status === 'running'
  const subagents = runningSubagents(thread)
  // A schedule run has only what the desktop's run card has: the chat and its composer.
  const isRun = thread?.scheduleId !== undefined
  const place = isRun ? t`Automation run` : project?.name
  const subtitle = [place, desktop?.machineName].filter(Boolean).join(' · ')
  const projectId = isRun ? null : (thread?.projectId ?? null)
  const showTools = projectId !== null && (canTerminal || canFiles)
  const showGit = projectId !== null && canGit && thread !== undefined && !thread.environmentName
  const composerSpace = (keyboard ? 0 : insets.bottom) + composerHeight + 44 + (subagents ? SUBAGENTS_PILL_SPACE : 0)

  const send = (text: string, images: PickedImage[]) =>
    request({ type: 'sendPrompt', threadId, text, ...(images.length > 0 ? { images: promptImages(images) } : {}) })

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
        >
          {detail.questions.map((question) => (
            <QuestionCard key={question.requestId} threadId={threadId} question={question} />
          ))}
          {detail.approvals.map((approval) => (
            <ApprovalCard key={approval.requestId} threadId={threadId} approval={approval} />
          ))}
        </TranscriptList>
        <View
          onLayout={(event) => setComposerHeight(event.nativeEvent.layout.height)}
          style={{
            position: 'absolute',
            left: 13,
            right: 13,
            bottom: keyboard ? 8 : Math.max(insets.bottom, 12) + 8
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
          {thread && !isRun ? <EnvironmentMenu thread={thread} running={running} /> : null}
          <Composer
            placeholder={t`Ask anything…`}
            inputLabel={t`Message`}
            sendLabel={running ? t`Queue message` : t`Send`}
            failedTitle={t`Not sent`}
            disabled={!connected}
            canAttach={canAttach}
            running={running}
            queued={detail.queued}
            onSend={send}
            onStop={() => request({ type: 'interrupt', threadId })}
          />
        </View>
        <ScreenHeader
          title={thread?.title ?? t`Thread`}
          subtitle={subtitle}
          left={<DrawerButton />}
          right={
            showTools || showGit ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {showGit && thread ? <GitMenu thread={thread} running={running} /> : null}
                {showTools && projectId ? (
                  <GlassCapsule
                    buttons={[
                      {
                        icon: 'terminal',
                        label: t`Terminals`,
                        hidden: !canTerminal,
                        onPress: () => void openTerminalMenu(projectId, project?.name)
                      },
                      {
                        icon: 'folder',
                        label: t`Files`,
                        hidden: !canFiles,
                        onPress: () => router.push({ pathname: '/thread/[threadId]/files', params: { threadId } })
                      }
                    ]}
                  />
                ) : null}
              </View>
            ) : undefined
          }
        />
      </View>
    </KeyboardAvoidingView>
  )
}
