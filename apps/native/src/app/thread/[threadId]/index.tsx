import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, View } from 'react-native'

import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { CAPABILITY_GIT, CAPABILITY_PROMPT_IMAGES } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCapsule } from '@/components/glass'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { errorMessage, rememberLastThread, request } from '@/connection/session'
import { loadOlder, loadTail, unwatchThread, watchThread } from '@/connection/sync'
import { ApprovalCard } from '@/features/chat/approval-card'
import { ChatItem } from '@/features/chat/chat-item'
import { Composer } from '@/features/chat/composer'
import { QuestionCard } from '@/features/chat/question-card'
import { SubagentGroup } from '@/features/chat/subagent-group'
import { SUBAGENTS_PILL_SPACE, SubagentsPill } from '@/features/chat/subagents-pill'
import { ToolRun, WorkFold } from '@/features/chat/tool-run'
import { type ChatRow, chatRows, firstTurnSubagentIndex } from '@/features/chat/utils'
import { GitMenu } from '@/features/git/git-menu'
import { EnvironmentMenu } from '@/features/threads/environment-menu'
import { markOpenedRead } from '@/features/threads/thread-actions'
import { runningSubagents } from '@/features/threads/utils'
import { showActions } from '@/lib/action-sheet'
import { type PickedImage, promptImages } from '@/lib/pick-images'
import { elapsed } from '@/lib/time'
import { useKeyboardVisible } from '@/lib/use-keyboard-visible'
import { useNow } from '@/lib/use-now'
import { i18n } from '@/locales/i18n'
import { useActiveDesktop, useCapability, useConnection } from '@/stores/connection'
import { useProject, useThread } from '@/stores/threads'
import { transcriptKey, useDetail, useTranscript } from '@/stores/transcripts'
import { useTheme } from '@/theme/use-theme'

const SIDE = 20

function WorkingLine({ since }: { since: number | null }) {
  const theme = useTheme()
  const { t } = useLingui()
  const now = useNow(1000)
  const duration = since ? elapsed(t, since, now) : null
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 4 }}>
      <StatusRing state='working' decorative />
      <Txt variant='meta' weight='semibold' color={theme.working}>
        {duration ? t`Working · ${duration}` : t`Working`}
      </Txt>
    </View>
  )
}

async function openTerminalMenu(projectId: string, projectName: string | undefined) {
  let terminals: { terminalId: string; title: string }[] = []
  try {
    terminals = (await request({ type: 'terminalList', projectId })).terminals
  } catch (error) {
    Alert.alert(i18n._(msg`Terminals unavailable`), errorMessage(error))
    return
  }
  const open = (terminalId: string, title: string) =>
    router.push({ pathname: '/terminal/[terminalId]', params: { terminalId, title, projectName: projectName ?? '' } })
  const count = terminals.length + 1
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
        onPress: () => open(terminal.terminalId, terminal.title)
      })),
      {
        label: i18n._(msg`Open new terminal`),
        onPress: () =>
          void request({ type: 'terminalOpen', projectId, cols: 48, rows: 24 })
            .then((result) => open(result.terminalId, i18n._(msg`Terminal ${count}`)))
            .catch((error: unknown) => Alert.alert(i18n._(msg`Could not open a terminal`), errorMessage(error)))
      }
    ],
    message
  )
}

export default function ThreadScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const headerInset = useHeaderInset()
  const params = useLocalSearchParams<{ threadId: string; sub?: string; title?: string }>()
  const threadId = params.threadId
  const subThreadId = params.sub ?? null
  const key = transcriptKey(threadId, subThreadId)
  const thread = useThread(threadId)
  const project = useProject(thread?.projectId)
  const transcript = useTranscript(key)
  const detail = useDetail(threadId)
  const desktop = useActiveDesktop()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const canTerminal = useCapability('terminal.v1')
  const canFiles = useCapability('files.v1')
  const canAttach = useCapability(CAPABILITY_PROMPT_IMAGES)
  const canGit = useCapability(CAPABILITY_GIT)
  const keyboard = useKeyboardVisible()
  const [composerHeight, setComposerHeight] = useState(48)
  const listRef = useRef<FlatList<ChatRow>>(null)
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    watchThread(threadId)
    if (subThreadId) void loadTail(threadId, subThreadId)
    else rememberLastThread(threadId)
    return () => unwatchThread(threadId)
  }, [threadId, subThreadId])

  useEffect(() => {
    if (thread?.unread && !subThreadId) markOpenedRead(threadId)
  }, [thread?.unread, threadId, subThreadId])

  const running = subThreadId
    ? detail.subThreads.some((sub) => sub.id === subThreadId && sub.status === 'running')
    : thread?.status === 'running'

  const data = useMemo(() => chatRows(transcript.items.slice().reverse()), [transcript.items])
  const subViews = useMemo(() => new Map(detail.subThreads.map((sub) => [sub.id, sub])), [detail.subThreads])
  const agent = thread?.agent ?? 'claude'
  const subagents = subThreadId ? null : runningSubagents(thread)

  const showSubagents = () => {
    const index = firstTurnSubagentIndex(data)
    if (index !== null) listRef.current?.scrollToIndex({ index, viewPosition: 0.5 })
  }

  const toggleGroup = useCallback((id: string) => {
    setOpenGroups((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }, [])

  // A work fold holds only the other kinds, so this never has to render one.
  const renderRow = useCallback(
    (row: ChatRow, footer: boolean): ReactNode => {
      switch (row.kind) {
        case 'subagents':
          return (
            <SubagentGroup
              id={row.id}
              threadId={threadId}
              agent={agent}
              members={row.members}
              views={subViews}
              open={openGroups.has(row.id)}
              onToggle={toggleGroup}
            />
          )
        case 'run':
          return <ToolRun items={row.items} />
        case 'work':
          return null
        case 'item':
          return <ChatItem item={row.item} threadId={threadId} footer={footer} />
      }
    },
    [agent, openGroups, subViews, threadId, toggleGroup]
  )

  const renderItem = useCallback(
    ({ item: row, index }: { item: ChatRow; index: number }) => {
      const newer = data[index - 1]
      const isUser = row.kind === 'item' && row.item.kind === 'user'
      const newerIsUser = newer?.kind === 'item' && newer.item.kind === 'user'
      const gap = newer && newerIsUser !== isUser ? 22 : 12
      const footer =
        row.kind === 'item' && row.item.kind === 'assistant' && (newer === undefined ? !running : newerIsUser)
      return (
        <View style={{ paddingHorizontal: SIDE, paddingBottom: gap }}>
          {row.kind === 'work' ? (
            <WorkFold durationMs={row.durationMs}>
              {row.rows.map((inner) => (
                <Fragment key={inner.id}>{renderRow(inner, false)}</Fragment>
              ))}
            </WorkFold>
          ) : (
            renderRow(row, footer)
          )}
        </View>
      )
    },
    [data, renderRow, running]
  )

  const title = subThreadId ? (params.title ?? t`Sub-thread`) : (thread?.title ?? t`Thread`)
  // A schedule run has only what the desktop's run card has: the chat and its composer.
  const isRun = thread?.scheduleId !== undefined
  const place = subThreadId ? t`Sub-thread` : isRun ? t`Automation run` : project?.name
  const subtitle = [place, desktop?.machineName].filter(Boolean).join(' · ')
  const projectId = isRun ? null : (thread?.projectId ?? null)
  const showTools = !subThreadId && projectId !== null && (canTerminal || canFiles)
  const showGit = !subThreadId && projectId !== null && canGit && thread !== undefined && !thread.environmentName

  const footer = (
    <View style={{ paddingHorizontal: SIDE, gap: 12, paddingBottom: 12 }}>
      {running ? <WorkingLine since={subThreadId ? null : (thread?.turnStartedAt ?? null)} /> : null}
      {subThreadId
        ? null
        : detail.questions.map((question) => (
            <QuestionCard key={question.requestId} threadId={threadId} question={question} />
          ))}
      {subThreadId
        ? null
        : detail.approvals.map((approval) => (
            <ApprovalCard key={approval.requestId} threadId={threadId} approval={approval} />
          ))}
    </View>
  )

  const composerSpace = subThreadId
    ? insets.bottom + 16
    : (keyboard ? 0 : insets.bottom) + composerHeight + 44 + (subagents ? SUBAGENTS_PILL_SPACE : 0)

  const send = (text: string, images: PickedImage[]) =>
    request({ type: 'sendPrompt', threadId, text, ...(images.length > 0 ? { images: promptImages(images) } : {}) })

  return (
    <KeyboardAvoidingView
      behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.background }}
    >
      <View style={{ flex: 1 }}>
        {transcript.loading && transcript.items.length === 0 ? (
          <StateView loading message={connected ? t`Loading the thread…` : t`Waiting for the desktop…`} />
        ) : transcript.error && transcript.items.length === 0 ? (
          <StateView
            title={t`Could not load this thread`}
            message={transcript.error}
            action={{ label: t`Try again`, onPress: () => void loadTail(threadId, subThreadId) }}
          />
        ) : (
          <FlatList
            ref={listRef}
            inverted
            data={data}
            keyExtractor={(row) => row.id}
            extraData={openGroups}
            renderItem={renderItem}
            ListHeaderComponent={footer}
            ListFooterComponent={
              transcript.loadingOlder ? (
                <ActivityIndicator style={{ paddingVertical: 16 }} color={theme.textSecondary} />
              ) : !transcript.hasMore && data.length > 0 ? (
                <Txt variant='caption' tone='tertiary' style={{ textAlign: 'center', paddingVertical: 16 }}>
                  <Trans>Start of the thread</Trans>
                </Txt>
              ) : undefined
            }
            ListEmptyComponent={
              <View style={{ paddingVertical: 60, alignItems: 'center' }}>
                <Txt tone='secondary'>
                  <Trans>No messages yet.</Trans>
                </Txt>
              </View>
            }
            onEndReached={() => void loadOlder(threadId, subThreadId)}
            onEndReachedThreshold={0.6}
            onScrollToIndexFailed={({ index, averageItemLength }) => {
              listRef.current?.scrollToOffset({ offset: index * averageItemLength })
              requestAnimationFrame(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.5 }))
            }}
            keyboardDismissMode='interactive'
            keyboardShouldPersistTaps='handled'
            contentContainerStyle={{ paddingTop: composerSpace, paddingBottom: headerInset + 12 }}
          />
        )}
        {subThreadId ? null : (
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
              {subagents ? <SubagentsPill counts={subagents} onPress={showSubagents} /> : null}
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
        )}
        <ScreenHeader
          title={title}
          subtitle={subtitle}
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
