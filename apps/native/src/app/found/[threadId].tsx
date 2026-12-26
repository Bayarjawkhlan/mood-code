import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ActivityIndicator, Alert, ScrollView, View } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import type { ChatItemView } from '@mood-code/protocol'
import { RequestError } from '@mood-code/protocol/client'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { refreshThreads } from '@/connection/sync'
import { useChatRow } from '@/features/chat/use-chat-row'
import { type Passage, addNewer, addOlder, passageOf, passageRows, rowHolds } from '@/features/search/passage'
import { openThread } from '@/lib/open-thread'
import { useBusy } from '@/lib/use-busy'
import { useProject } from '@/stores/threads'
import { HAIRLINE } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const PAGE = 40
// How much of the next page is asked for before it is reached, in screens.
const AHEAD = 0.6
const NO_ITEMS: ChatItemView[] = []
const NO_SUB_VIEWS = new Map<string, never>()

type Params = {
  threadId: string
  title: string
  agent: string
  projectId?: string
  itemId?: string
  subThreadId?: string
  archived?: '1'
}

export default function FoundScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { threadId, title, agent, projectId, itemId, subThreadId, archived } = useLocalSearchParams<Params>()
  const project = useProject(projectId)
  const [passage, setPassage] = useState<Passage | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The list opens at the match; what is above it joins after the first layout, and the list keeps its place then.
  const [isPlaced, setPlaced] = useState(itemId === undefined)
  const loading = useRef(false)
  const place = useRef({ y: 0, height: 0, content: 0 })
  const [busy, run] = useBusy()
  const { renderRow } = useChatRow({ threadId, agent, subViews: NO_SUB_VIEWS })

  const ask = useCallback(
    (from: { around?: string; before?: string; after?: string }) =>
      request({
        type: 'getTranscript',
        threadId,
        ...(subThreadId !== undefined && { subThreadId }),
        ...from,
        limit: PAGE
      }),
    [subThreadId, threadId]
  )

  const load = useCallback(
    () =>
      ask(itemId === undefined ? {} : { around: itemId }).then(
        (page) => {
          setError(null)
          setPassage(passageOf(page))
        },
        (failure: unknown) => setError(errorMessage(failure))
      ),
    [ask, itemId]
  )

  useEffect(() => {
    void load()
  }, [load])

  const grow = async (side: 'before' | 'after') => {
    const edge = side === 'before' ? passage?.items[0] : passage?.items.at(-1)
    const isOpen = side === 'before' ? passage?.hasOlder : passage?.hasNewer
    if (!edge || !isOpen || loading.current) return
    loading.current = true
    try {
      const page = await ask({ [side]: edge.id })
      setPassage((current) => current && (side === 'before' ? addOlder(current, page) : addNewer(current, page)))
    } catch (failure) {
      // The item the page started from is gone, so the passage is read again around the match.
      if (failure instanceof RequestError && failure.code === 'staleCursor') void load()
    } finally {
      loading.current = false
    }
  }

  const rows = useMemo(() => passageRows(passage?.items ?? NO_ITEMS), [passage])
  const matchAt = itemId === undefined ? -1 : rows.findIndex((row) => rowHolds(row, itemId))
  const shown = isPlaced || matchAt < 0 ? rows : rows.slice(matchAt)
  const matchId = rows[matchAt]?.id

  const growNearEdges = () => {
    const { y, height, content } = place.current
    if (height === 0) return
    if (isPlaced && y < height * AHEAD) void grow('before')
    if (content - y - height < height * AHEAD) void grow('after')
  }

  const unarchive = async () => {
    try {
      await request({ type: 'archive', threadId, archived: false })
      await refreshThreads()
      openThread(threadId)
    } catch (failure) {
      Alert.alert(t`Could not unarchive the thread`, errorMessage(failure))
    }
  }
  const showNewest = () => {
    if (subThreadId === undefined) openThread(threadId)
    else router.replace({ pathname: '/thread/[threadId]/sub/[subThreadId]', params: { threadId, subThreadId, title } })
  }

  const subtitle = [
    archived ? t`Archived` : null,
    subThreadId === undefined ? null : t`Sub-thread`,
    project?.name
  ].filter(Boolean)
  const footerHeight = insets.bottom + 66

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {passage === null ? (
        error === null ? (
          <StateView loading message={t`Loading the thread…`} />
        ) : (
          <StateView
            title={t`Could not load this thread`}
            message={error}
            action={{ label: t`Try again`, onPress: () => void load() }}
          />
        )
      ) : (
        // A virtualized list goes blank when a page joins above it, because it guesses the heights of the new rows.
        <ScrollView
          onLayout={({ nativeEvent }) => {
            place.current.height = nativeEvent.layout.height
            requestAnimationFrame(() => setPlaced(true))
          }}
          onContentSizeChange={(_, height) => {
            place.current.content = height
            growNearEdges()
          }}
          onScroll={({ nativeEvent }) => {
            place.current.y = nativeEvent.contentOffset.y
            growNearEdges()
          }}
          scrollEventThrottle={64}
          // The header is the first child, so the first row is the second.
          maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
          contentContainerStyle={{ paddingTop: headerInset, paddingBottom: footerHeight }}
        >
          <View collapsable={false}>
            {!isPlaced ? null : passage.hasOlder ? (
              <ActivityIndicator style={{ paddingVertical: 16 }} color={theme.textSecondary} />
            ) : (
              <Txt variant='caption' tone='tertiary' style={{ textAlign: 'center', paddingVertical: 16 }}>
                <Trans>Start of the thread</Trans>
              </Txt>
            )}
          </View>
          {shown.map((row) => (
            <FoundRow
              key={row.id}
              isMatch={row.id === matchId}
              isUser={row.kind === 'item' && row.item.kind === 'user'}
            >
              {renderRow(row, false)}
            </FoundRow>
          ))}
          {passage.hasNewer ? (
            <ActivityIndicator style={{ paddingVertical: 16 }} color={theme.textSecondary} />
          ) : (
            <Txt variant='caption' tone='tertiary' style={{ textAlign: 'center', paddingVertical: 20 }}>
              {archived ? t`End of the thread` : t`Newest message when you opened this`}
            </Txt>
          )}
        </ScrollView>
      )}
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingHorizontal: 17,
          paddingTop: 12,
          paddingBottom: Math.max(insets.bottom, 12),
          borderTopWidth: HAIRLINE,
          borderTopColor: theme.line,
          backgroundColor: theme.background
        }}
      >
        {archived ? (
          <Button label={t`Unarchive`} fill disabled={busy} onPress={() => run(unarchive)} />
        ) : (
          <Button label={t`Go to the newest message`} fill onPress={showNewest} />
        )}
      </View>
      <ScreenHeader title={title} subtitle={subtitle.join(' · ')} />
    </View>
  )
}

type FoundRowProps = { isMatch: boolean; isUser: boolean; children: ReactNode }

function FoundRow({ isMatch, isUser, children }: FoundRowProps) {
  const theme = useTheme()
  const mark = { position: 'absolute', top: isUser ? 10 : 0, bottom: 0, left: 0, backgroundColor: theme.tint } as const
  return (
    <View
      collapsable={false}
      style={{ paddingHorizontal: 20, paddingTop: isUser ? 22 : 12, paddingBottom: isMatch ? 12 : 0 }}
    >
      {isMatch ? (
        <>
          <View style={[mark, { right: 0, opacity: 0.12 }]} />
          <View style={[mark, { width: 3 }]} />
        </>
      ) : null}
      {children}
    </View>
  )
}
