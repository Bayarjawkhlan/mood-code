import { useCallback, useEffect, useMemo } from 'react'

import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, View } from 'react-native'

import type { ChatItemView } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCapsule } from '@/components/glass'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { Spinner } from '@/components/spinner'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { loadOlder, loadTail, unwatchThread, watchThread } from '@/connection/sync'
import { ApprovalCard } from '@/features/chat/approval-card'
import { ChatItem } from '@/features/chat/chat-item'
import { Composer } from '@/features/chat/composer'
import { showActions } from '@/lib/action-sheet'
import { elapsed } from '@/lib/time'
import { useKeyboardVisible } from '@/lib/use-keyboard-visible'
import { useNow } from '@/lib/use-now'
import { useActiveDesktop, useCapability, useConnection } from '@/stores/connection'
import { patchThread, useProject, useThread } from '@/stores/threads'
import { transcriptKey, useDetail, useTranscript } from '@/stores/transcripts'
import { useTheme } from '@/theme/use-theme'

const SIDE = 20

function WorkingLine({ since }: { since: number | null }) {
  const theme = useTheme()
  const now = useNow(1000)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 4 }}>
      <Spinner color={theme.working} />
      <Txt variant='meta' weight='semibold' color={theme.working}>
        Working{since ? ` · ${elapsed(since, now)}` : ''}
      </Txt>
    </View>
  )
}

async function openTerminalMenu(projectId: string, projectName: string) {
  let terminals: { terminalId: string; title: string }[] = []
  try {
    terminals = (await request({ type: 'terminalList', projectId })).terminals
  } catch (error) {
    Alert.alert('Terminals unavailable', errorMessage(error))
    return
  }
  const open = (terminalId: string, title: string) =>
    router.push({ pathname: '/terminal/[terminalId]', params: { terminalId, title, projectName } })
  showActions(
    'Terminal',
    [
      ...terminals.map((terminal) => ({
        label: terminal.title,
        onPress: () => open(terminal.terminalId, terminal.title)
      })),
      {
        label: 'Open new terminal',
        onPress: () =>
          void request({ type: 'terminalOpen', projectId, cols: 48, rows: 24 })
            .then((result) => open(result.terminalId, `Terminal ${terminals.length + 1}`))
            .catch((error: unknown) => Alert.alert('Could not open a terminal', errorMessage(error)))
      }
    ],
    terminals.length === 0 ? `No shells are open for ${projectName} yet.` : `Shells running in ${projectName}`
  )
}

export default function ThreadScreen() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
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
  const keyboard = useKeyboardVisible()

  useEffect(() => {
    watchThread(threadId)
    if (subThreadId) void loadTail(threadId, subThreadId)
    return () => unwatchThread(threadId)
  }, [threadId, subThreadId])

  useEffect(() => {
    if (thread?.unread && !subThreadId) patchThread(threadId, { unread: false })
  }, [thread?.unread, threadId, subThreadId])

  const running = subThreadId
    ? detail.subThreads.some((sub) => sub.id === subThreadId && sub.status === 'running')
    : thread?.status === 'running'

  const data = useMemo(() => transcript.items.slice().reverse(), [transcript.items])

  const renderItem = useCallback(
    ({ item, index }: { item: ChatItemView; index: number }) => {
      const newer = data[index - 1]
      const footer = item.kind === 'assistant' && (newer === undefined ? !running : newer.kind === 'user')
      const gap = newer && (newer.kind === 'user') !== (item.kind === 'user') ? 22 : 12
      return (
        <View style={{ paddingHorizontal: SIDE, paddingBottom: gap }}>
          <ChatItem item={item} threadId={threadId} footer={footer} />
        </View>
      )
    },
    [data, running, threadId]
  )

  const title = subThreadId ? (params.title ?? 'Sub-thread') : (thread?.title ?? 'Thread')
  const subtitle = [subThreadId ? 'Sub-thread' : project?.name, desktop?.machineName].filter(Boolean).join(' · ')
  const projectId = thread?.projectId ?? null
  const showTools = !subThreadId && projectId !== null && (canTerminal || canFiles)

  const footer = (
    <View style={{ paddingHorizontal: SIDE, gap: 12, paddingBottom: 12 }}>
      {running ? <WorkingLine since={subThreadId ? null : (thread?.turnStartedAt ?? null)} /> : null}
      {subThreadId
        ? null
        : detail.approvals.map((approval) => (
            <ApprovalCard key={approval.requestId} threadId={threadId} approval={approval} />
          ))}
    </View>
  )

  const composerSpace = subThreadId ? insets.bottom + 16 : (keyboard ? 0 : insets.bottom) + 92

  return (
    <KeyboardAvoidingView
      behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.background }}
    >
      <View style={{ flex: 1 }}>
        {transcript.loading && transcript.items.length === 0 ? (
          <StateView loading message={connected ? 'Loading the thread…' : 'Waiting for the desktop…'} />
        ) : transcript.error && transcript.items.length === 0 ? (
          <StateView
            title='Could not load this thread'
            message={transcript.error}
            action={{ label: 'Try again', onPress: () => void loadTail(threadId, subThreadId) }}
          />
        ) : (
          <FlatList
            inverted
            data={data}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            ListHeaderComponent={footer}
            ListFooterComponent={
              transcript.loadingOlder ? (
                <ActivityIndicator style={{ paddingVertical: 16 }} color={theme.textSecondary} />
              ) : !transcript.hasMore && data.length > 0 ? (
                <Txt variant='caption' tone='tertiary' style={{ textAlign: 'center', paddingVertical: 16 }}>
                  Start of the thread
                </Txt>
              ) : undefined
            }
            ListEmptyComponent={
              <View style={{ paddingVertical: 60, alignItems: 'center' }}>
                <Txt tone='secondary'>No messages yet.</Txt>
              </View>
            }
            onEndReached={() => void loadOlder(threadId, subThreadId)}
            onEndReachedThreshold={0.6}
            keyboardDismissMode='interactive'
            keyboardShouldPersistTaps='handled'
            contentContainerStyle={{ paddingTop: composerSpace, paddingBottom: headerInset + 12 }}
          />
        )}
        {subThreadId ? null : (
          <View
            style={{
              position: 'absolute',
              left: 13,
              right: 13,
              bottom: keyboard ? 8 : Math.max(insets.bottom, 12) + 8
            }}
          >
            <Composer
              placeholder={thread?.agent.toLowerCase().includes('codex') ? 'Ask Codex…' : 'Ask Claude…'}
              running={running}
              queued={detail.queued}
              disabled={!connected}
              onSend={(text) => request({ type: 'sendPrompt', threadId, text })}
              onStop={() => request({ type: 'interrupt', threadId })}
            />
          </View>
        )}
        <ScreenHeader
          title={title}
          subtitle={subtitle}
          right={
            showTools && projectId ? (
              <GlassCapsule
                buttons={[
                  {
                    icon: 'terminal',
                    label: 'Terminals',
                    hidden: !canTerminal,
                    onPress: () => void openTerminalMenu(projectId, project?.name ?? 'this project')
                  },
                  {
                    icon: 'folder',
                    label: 'Files',
                    hidden: !canFiles,
                    onPress: () => router.push({ pathname: '/thread/[threadId]/files', params: { threadId } })
                  }
                ]}
              />
            ) : undefined
          }
        />
      </View>
    </KeyboardAvoidingView>
  )
}
