import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ActivityIndicator, FlatList, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import type { ChatItemView, ResultFor, SessionSource } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { errorMessage, request } from '@/connection/session'
import { useChatRow } from '@/features/chat/use-chat-row'
import { type ChatRow, chatRows } from '@/features/chat/utils'
import { openThread } from '@/lib/open-thread'
import { timeAgo } from '@/lib/time'
import { useConnection } from '@/stores/connection'
import { HAIRLINE } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const NO_SUB_VIEWS = new Map<string, never>()

type Loaded = ResultFor<'getSession'>
type Params = { source: SessionSource; id: string; title: string }

// A session is no thread yet, so rows that lead into one have nothing to open.
const isReadable = (row: ChatRow) => row.kind !== 'changes'

export default function SessionScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { source, id, title } = useLocalSearchParams<Params>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [items, setItems] = useState<ChatItemView[]>([])
  const [error, setError] = useState<string | null>(null)
  const loading = useRef(false)
  const agent = loaded?.session.agent ?? 'claude'
  const { renderRow, openGroups } = useChatRow({ threadId: '', agent, subViews: NO_SUB_VIEWS })

  const load = useCallback(
    () =>
      request({ type: 'getSession', source, id }, SLOW_TIMEOUT_MS).then(
        (page) => {
          setError(null)
          setLoaded(page)
          setItems(page.items)
        },
        (failure: unknown) => setError(errorMessage(failure))
      ),
    [id, source]
  )

  useEffect(() => {
    if (connected) void load()
  }, [connected, load])

  const older = async () => {
    const before = loaded?.nextBefore ?? null
    if (before === null || loading.current) return
    loading.current = true
    try {
      const page = await request({ type: 'getSession', source, id, before }, SLOW_TIMEOUT_MS)
      setLoaded((current) => current && { ...current, nextBefore: page.nextBefore })
      setItems((current) => [...page.items, ...current])
    } catch {
      // Scrolling up again asks again.
    } finally {
      loading.current = false
    }
  }

  const rows = useMemo(() => chatRows(items.slice().reverse()).flatMap(flat).filter(isReadable), [items])
  const session = loaded?.session
  const about = session
    ? [
        session.folder,
        session.branch,
        session.model,
        plural(session.turns, { one: '# prompt', other: '# prompts' }),
        timeAgo(t, session.updatedAt)
      ]
        .filter(Boolean)
        .join(' · ')
    : ''

  const threadId = session?.threadId ?? null
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {loaded ? (
        <FlatList
          inverted
          data={rows}
          keyExtractor={(row) => row.id}
          extraData={openGroups}
          renderItem={({ item }) => (
            <View style={{ paddingHorizontal: 20, paddingBottom: 16 }}>{renderRow(item, false)}</View>
          )}
          onEndReached={() => void older()}
          onEndReachedThreshold={0.6}
          ListEmptyComponent={
            <Txt tone='secondary' style={{ textAlign: 'center', padding: 60 }}>
              <Trans>No messages in this session.</Trans>
            </Txt>
          }
          ListFooterComponent={
            <View style={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 20, gap: 8 }}>
              {loaded.nextBefore === null ? (
                <>
                  <Txt variant='caption' tone='secondary' selectable>
                    {about}
                  </Txt>
                  {loaded.truncated ? (
                    <Txt variant='caption' color={theme.warning}>
                      {t`This session is very long, so its beginning is left out.`}
                    </Txt>
                  ) : null}
                </>
              ) : (
                <ActivityIndicator color={theme.textSecondary} />
              )}
            </View>
          }
          contentContainerStyle={{ paddingTop: insets.bottom + 84, paddingBottom: headerInset }}
        />
      ) : error === null ? (
        <StateView loading message={connected ? t`Reading the session…` : t`Waiting for the desktop…`} />
      ) : (
        <StateView
          title={t`Could not read the session`}
          message={error}
          action={{ label: t`Try again`, onPress: () => void load() }}
        />
      )}
      {session ? (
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
          {threadId === null ? (
            session.canImport ? (
              <Button
                label={t`Import as a thread`}
                kind='primary'
                fill
                disabled={!connected}
                onPress={() =>
                  router.push({
                    pathname: '/session/import',
                    params: {
                      source,
                      id,
                      title,
                      ...(session.folder !== null && { folder: session.folder }),
                      ...(session.folderExists && { folderExists: '1' }),
                      ...(session.projectId !== null && { projectId: session.projectId }),
                      ...(loaded?.canResume && { canResume: '1' })
                    }
                  })
                }
              />
            ) : (
              <Txt variant='meta' tone='secondary' style={{ textAlign: 'center' }}>
                {t`Mood Code can only show this one. It cannot be imported.`}
              </Txt>
            )
          ) : (
            <Button label={t`Open its thread`} kind='primary' fill onPress={() => openThread(threadId)} />
          )}
        </View>
      ) : null}
      <ScreenHeader title={title} subtitle={t`To read only`} />
    </View>
  )
}

// Folded work would hide most of what there is to read here; an inverted list wants its rows newest first.
function flat(row: ChatRow): ChatRow[] {
  return row.kind === 'work' ? row.rows.slice().reverse() : [row]
}
