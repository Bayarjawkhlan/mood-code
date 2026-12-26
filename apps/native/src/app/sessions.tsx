import { useState } from 'react'

import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { MAX_SESSION_SEARCH_CHARS, type SessionSource, type SessionView } from '@mood-code/protocol'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { FilterMenu } from '@/components/filter-menu'
import { ProviderMark } from '@/components/provider-mark'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { SearchField } from '@/components/search-field'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { MarkedText } from '@/features/search/marked-text'
import { sessionKey } from '@/features/sessions/pages'
import { useSessions } from '@/features/sessions/use-sessions'
import { timeAgo } from '@/lib/time'
import { useNow } from '@/lib/use-now'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

const TOOLS_HEIGHT = 112

function SessionRow({ session, now }: { session: SessionView; now: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { source, id, agent, title, firstPrompt, folder, branch, turns, updatedAt, snippet, threadId } = session
  const name = title || firstPrompt || t`Session without a title`
  const about = [timeAgo(t, updatedAt, now), plural(turns, { one: '# prompt', other: '# prompts' }), branch]
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/session', params: { source, id, title: name } })}
      accessibilityRole='button'
      accessibilityHint={t`Opens the session to read it`}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : 'transparent' })}
    >
      <View style={{ minHeight: 62, flexDirection: 'row', gap: 12, paddingHorizontal: 17, paddingVertical: 12 }}>
        <View style={{ paddingTop: 2 }}>
          <ProviderMark agent={agent} size={17} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant='meta' weight='medium' numberOfLines={2}>
            {name}
          </Txt>
          {snippet.length > 0 ? (
            <MarkedText variant='caption' tone='secondary' numberOfLines={3} parts={snippet} />
          ) : null}
          <Txt variant='caption' tone='secondary' numberOfLines={1} ellipsizeMode='middle'>
            {folder ?? t`No folder`}
          </Txt>
          <Txt variant='caption' tone='secondary' numberOfLines={1}>
            {about.filter(Boolean).join(' · ')}
          </Txt>
          {threadId === null ? null : (
            <Txt variant='caption' color={theme.ok}>
              {t`Imported already`}
            </Txt>
          )}
        </View>
      </View>
      <View style={{ height: 0.5, marginLeft: 46, backgroundColor: theme.separator }} />
    </Pressable>
  )
}

export default function SessionsScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const now = useNow(60_000)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [query, setQuery] = useState('')
  const [source, setSource] = useState<SessionSource | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const { list, error, isWaiting, load, more } = useSessions(query, source)
  const refresh = async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const counts = list?.counts ?? []
  const total = list?.total ?? 0
  const found = plural(total, { one: '# session', other: '# sessions' })

  const body = () => {
    if (!connected && !list)
      return <StateView title={t`Not connected`} message={t`Sessions are read from the computer.`} />
    if (error !== null)
      return (
        <StateView
          title={t`Could not read the sessions`}
          message={error}
          action={{ label: t`Try again`, onPress: () => void load() }}
        />
      )
    if (!list) return <StateView loading message={t`Looking for sessions…`} />
    if (list.sessions.length === 0)
      return list.indexing || isWaiting ? (
        <StateView loading message={t`Looking for sessions…`} />
      ) : (
        <StateView
          title={query.trim() === '' ? t`No sessions` : t`Nothing found`}
          message={
            query.trim() === ''
              ? t`Sessions you ran in a terminal, outside Mood Code, show up here.`
              : t`No session has these words.`
          }
        />
      )
    return (
      <FlatList
        data={list.sessions}
        keyExtractor={sessionKey}
        renderItem={({ item }) => <SessionRow session={item} now={now} />}
        onEndReached={() => void more()}
        onEndReachedThreshold={0.8}
        keyboardDismissMode='on-drag'
        keyboardShouldPersistTaps='handled'
        automaticallyAdjustKeyboardInsets
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.textSecondary} />
        }
        ListFooterComponent={
          list.hasMore ? <ActivityIndicator style={{ padding: 20 }} color={theme.textSecondary} /> : undefined
        }
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        style={{ opacity: isWaiting ? 0.5 : 1 }}
      />
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: headerInset + TOOLS_HEIGHT }}>
      {body()}
      <View
        style={{
          position: 'absolute',
          top: headerInset,
          left: 0,
          right: 0,
          paddingHorizontal: 17,
          paddingTop: 10,
          gap: 10
        }}
      >
        <SearchField
          value={query}
          onChangeText={(text) => setQuery(text.slice(0, MAX_SESSION_SEARCH_CHARS))}
          placeholder={t`Search title, words or folder`}
          style={{ height: 44 }}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <FilterMenu
            header={t`Made with`}
            allLabel={t`All agents`}
            options={counts.map((one) => ({ id: one.source, label: `${one.label} (${one.count})` }))}
            selectedId={source}
            onSelect={(id) => setSource(counts.find((one) => one.source === id)?.source ?? null)}
          />
          {list ? (
            <Txt variant='caption' tone='secondary' numberOfLines={1} style={{ flex: 1 }}>
              {list.indexing ? t`${found}, still looking…` : found}
            </Txt>
          ) : null}
          {list?.indexing ? <ActivityIndicator size='small' color={theme.textSecondary} /> : null}
        </View>
      </View>
      <ScreenHeader title={t`Import a session`} subtitle={t`From the terminal`} />
    </View>
  )
}
