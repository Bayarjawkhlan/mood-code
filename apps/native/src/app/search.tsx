import { useMemo, useState } from 'react'

import { ActivityIndicator, FlatList, Keyboard, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { MAX_THREAD_SEARCH_CHARS, type ThreadHit } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { SearchField } from '@/components/search-field'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { chatTitle } from '@/features/bots/labels'
import { HitMatchRow, type HitRow, HitThreadRow, hitRows } from '@/features/search/hit-rows'
import { useThreadSearch } from '@/features/search/use-thread-search'
import { openThread } from '@/lib/open-thread'
import { useNow } from '@/lib/use-now'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

const FIELD_SPACE = 64

export default function SearchScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const now = useNow(60_000)
  const { query: given } = useLocalSearchParams<{ query?: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [query, setQuery] = useState(given ?? '')
  const { hits, failed, isWaiting, isOver, error, more, retry } = useThreadSearch(query)
  const rows = useMemo(() => hitRows(hits), [hits])
  const isEmpty = query.trim() === ''

  const openMatch = ({ thread, archived }: ThreadHit, match?: ThreadHit['matches'][number]) => {
    Keyboard.dismiss()
    router.push({
      pathname: '/found/[threadId]',
      params: {
        threadId: thread.id,
        title: chatTitle(t, thread),
        agent: thread.agent,
        ...(thread.projectId && { projectId: thread.projectId }),
        ...(match && { itemId: match.itemId }),
        ...(match?.subThreadId !== undefined && { subThreadId: match.subThreadId }),
        ...(archived && { archived: '1' })
      }
    })
  }
  const openHit = (hit: ThreadHit) => {
    if (hit.archived) openMatch(hit, hit.matches[0])
    else openThread(hit.thread.id)
  }

  const renderRow = ({ item }: { item: HitRow }) => {
    switch (item.type) {
      case 'thread':
        return <HitThreadRow hit={item.hit} query={query} now={now} onOpen={() => openHit(item.hit)} />
      case 'match':
        return <HitMatchRow match={item.match} onOpen={() => openMatch(item.hit, item.match)} />
      case 'more':
        return (
          <Txt variant='caption' tone='secondary' style={{ marginLeft: 47, paddingRight: 17, paddingVertical: 10 }}>
            {t`More messages in this thread match. Add a word to narrow it down.`}
          </Txt>
        )
    }
  }

  const failedNames = failed.join(', ')
  const count = hits.length
  const footer = (
    <View style={{ paddingHorizontal: 17, paddingVertical: 18, gap: 10, alignItems: 'center' }}>
      {isWaiting ? <ActivityIndicator color={theme.textSecondary} /> : null}
      {error !== null ? (
        <>
          <Txt variant='meta' tone='danger' style={{ textAlign: 'center' }}>
            {error}
          </Txt>
          <Button label={t`Try again`} fill onPress={retry} />
        </>
      ) : null}
      {failed.length > 0 ? (
        <Txt variant='caption' tone='secondary' style={{ textAlign: 'center' }}>
          {t`Could not search on ${failedNames}.`}
        </Txt>
      ) : null}
      {isOver && count > 0 ? (
        <Txt variant='caption' tone='tertiary'>
          {plural(count, { one: '# thread. That is all.', other: '# threads. That is all.' })}
        </Txt>
      ) : null}
    </View>
  )

  const body = () => {
    if (isEmpty)
      return (
        <StateView
          nearTop
          title={t`Search all messages`}
          message={t`Finds words in what you and the agents wrote, in archived threads too.`}
        />
      )
    if (!connected && rows.length === 0)
      return <StateView nearTop title={t`Not connected`} message={t`Messages are searched on the computer.`} />
    if (rows.length === 0 && isWaiting) return <StateView nearTop loading message={t`Searching all messages…`} />
    if (rows.length === 0 && error !== null)
      return (
        <StateView
          nearTop
          title={t`The search stopped`}
          message={error}
          action={{ label: t`Try again`, onPress: retry }}
        />
      )
    if (rows.length === 0)
      return (
        <StateView
          nearTop
          title={t`Nothing found`}
          message={
            failed.length > 0
              ? t`No message matches. ${failedNames} could not be searched.`
              : t`No message or title matches. Try fewer words.`
          }
        />
      )
    return (
      <FlatList
        data={rows}
        keyExtractor={(row) => row.id}
        renderItem={renderRow}
        ListFooterComponent={footer}
        onEndReached={more}
        onEndReachedThreshold={0.8}
        keyboardDismissMode='on-drag'
        keyboardShouldPersistTaps='handled'
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      />
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: headerInset + FIELD_SPACE }}>
      {body()}
      <View style={{ position: 'absolute', top: headerInset, left: 0, right: 0, padding: 10, paddingHorizontal: 17 }}>
        <SearchField
          value={query}
          onChangeText={(text) => setQuery(text.slice(0, MAX_THREAD_SEARCH_CHARS))}
          placeholder={t`Words in any message`}
          autoFocus={given === undefined || given === ''}
          style={{ height: 44 }}
        />
      </View>
      <ScreenHeader title={t`Search messages`} />
    </View>
  )
}
