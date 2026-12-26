import { Fragment, type ReactNode, type Ref, useCallback, useImperativeHandle, useMemo, useRef } from 'react'

import { ActivityIndicator, FlatList, View } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'

import { useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { loadOlder, loadTail } from '@/connection/sync'
import { WorkFold } from '@/features/chat/tool-run'
import { useChatRow } from '@/features/chat/use-chat-row'
import { type ChatRow, type UserItem, chatRows, firstTurnSubagentIndex } from '@/features/chat/utils'
import { elapsed } from '@/lib/time'
import { useNow } from '@/lib/use-now'
import { useConnection } from '@/stores/connection'
import { useThread } from '@/stores/threads'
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

export type TranscriptHandle = { showSubagents: () => void; showLatest: () => void }

type Props = {
  threadId: string
  subThreadId: string | null
  running: boolean
  since: number | null
  bottomSpace: number
  // What covers the chat below the header.
  topSpace?: number
  onHoldPrompt?: (item: UserItem) => void
  ref?: Ref<TranscriptHandle>
  children?: ReactNode
}

export function TranscriptList(props: Props) {
  const { threadId, subThreadId, running, since, bottomSpace, topSpace = 0, onHoldPrompt, ref, children } = props
  const theme = useTheme()
  const { t } = useLingui()
  const headerInset = useHeaderInset()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const agent = useThread(threadId)?.agent ?? 'claude'
  const transcript = useTranscript(transcriptKey(threadId, subThreadId))
  const { subThreads } = useDetail(threadId)
  const listRef = useRef<FlatList<ChatRow>>(null)

  const data = useMemo(() => chatRows(transcript.items.slice().reverse()), [transcript.items])
  const subViews = useMemo(() => new Map(subThreads.map((sub) => [sub.id, sub])), [subThreads])

  useImperativeHandle(ref, () => ({
    showSubagents: () => {
      const index = firstTurnSubagentIndex(data)
      if (index !== null) listRef.current?.scrollToIndex({ index, viewPosition: 0.5 })
    },
    showLatest: () => listRef.current?.scrollToOffset({ offset: 0 })
  }))

  const { renderRow, openGroups } = useChatRow({ threadId, agent, subViews, onHoldPrompt })

  const renderItem = useCallback(
    ({ item: row, index }: { item: ChatRow; index: number }) => {
      const newer = data[index - 1]
      const isUser = row.kind === 'item' && row.item.kind === 'user'
      const newerIsUser = newer?.kind === 'item' && newer.item.kind === 'user'
      const gap = newer && newerIsUser !== isUser ? 22 : 12
      const footer =
        row.kind === 'item' &&
        row.item.kind === 'assistant' &&
        (newer === undefined ? !running : newerIsUser || newer.kind === 'changes')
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

  if (transcript.loading && transcript.items.length === 0)
    return <StateView loading message={connected ? t`Loading the thread…` : t`Waiting for the desktop…`} />
  if (transcript.error && transcript.items.length === 0)
    return (
      <StateView
        title={t`Could not load this thread`}
        message={transcript.error}
        action={{ label: t`Try again`, onPress: () => void loadTail(threadId, subThreadId) }}
      />
    )

  return (
    <FlatList
      ref={listRef}
      inverted
      data={data}
      keyExtractor={(row) => row.id}
      extraData={openGroups}
      renderItem={renderItem}
      ListHeaderComponent={
        <View style={{ paddingHorizontal: SIDE, gap: 12, paddingBottom: 12 }}>
          {running ? <WorkingLine since={since} /> : null}
          {children}
        </View>
      }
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
      contentContainerStyle={{ paddingTop: bottomSpace, paddingBottom: headerInset + topSpace + 12 }}
    />
  )
}
