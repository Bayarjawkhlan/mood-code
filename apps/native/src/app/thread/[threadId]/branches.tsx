import { useEffect, useState } from 'react'

import { FlatList, Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { GitBranchView } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { Icon } from '@/components/icon'
import { SearchField } from '@/components/search-field'
import { SheetHeader } from '@/components/sheet-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { confirmSwitch } from '@/features/git/actions'
import { relativeTime } from '@/lib/time'
import { useNow } from '@/lib/use-now'
import { useThread } from '@/stores/threads'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

export default function BranchesSheet() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const params = useLocalSearchParams<{ threadId: string }>()
  const threadId = params.threadId
  const thread = useThread(threadId)
  const now = useNow(60_000)
  const [branches, setBranches] = useState<GitBranchView[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let live = true
    request({ type: 'gitBranches', threadId }).then(
      (result) => {
        if (live) setBranches(result.branches)
      },
      (failure: unknown) => {
        if (live) setError(errorMessage(failure))
      }
    )
    return () => {
      live = false
    }
  }, [threadId])

  const running = thread?.status === 'running'
  const needle = query.trim().toLowerCase()
  const shown = (branches ?? []).filter((branch) => branch.name.toLowerCase().includes(needle))

  const choose = (branch: GitBranchView) => {
    if (branch.isCurrent || running) return
    confirmSwitch(threadId, branch.name, () => router.back())
  }

  const renderItem = ({ item }: { item: GitBranchView }) => {
    const age = relativeTime(t, item.committedAt, now)
    const { ahead, behind } = item
    return (
      <Pressable
        onPress={() => choose(item)}
        disabled={item.isCurrent || running}
        accessibilityRole='button'
        accessibilityState={{ selected: item.isCurrent, disabled: item.isCurrent || running }}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, minHeight: 54 }}>
          <Icon
            name={item.isRemote ? 'globe' : 'branch'}
            size={16}
            color={item.isCurrent ? theme.tint : theme.textSecondary}
          />
          <View style={{ flex: 1, minWidth: 0, paddingVertical: 8 }}>
            <Txt variant='small' numberOfLines={1} style={{ fontFamily: FONTS.mono }}>
              {item.name}
            </Txt>
            <Txt variant='caption' tone='tertiary' numberOfLines={1}>
              {ahead > 0 || behind > 0 ? t`${age} · ↑${ahead} ↓${behind}` : age}
            </Txt>
          </View>
          {item.isCurrent ? <Icon name='check' size={16} color={theme.tint} /> : null}
        </View>
      </Pressable>
    )
  }

  const header = (
    <View style={{ gap: 8, paddingBottom: 8 }}>
      <SheetHeader
        title={t`Switch branch`}
        left={<GlassCircle icon='close' label={t`Cancel`} onPress={() => router.back()} />}
      />
      {running ? (
        <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 20 }}>
          {t`The agent is working. Switch branch after this turn.`}
        </Txt>
      ) : null}
      <View style={{ paddingHorizontal: 16 }}>
        <SearchField value={query} onChangeText={setQuery} placeholder={t`Search branches`} />
      </View>
    </View>
  )

  return (
    <FlatList
      data={shown}
      keyExtractor={(item) => `${item.isRemote ? 'r' : 'l'}:${item.name}`}
      renderItem={renderItem}
      ListHeaderComponent={header}
      keyboardShouldPersistTaps='handled'
      contentContainerStyle={{ paddingBottom: insets.bottom + 24, flexGrow: 1 }}
      ListEmptyComponent={
        error ? (
          <StateView title={t`Could not list branches`} message={error} />
        ) : branches === null ? (
          <StateView loading message={t`Reading branches…`} />
        ) : (
          <StateView title={t`No matching branches`} />
        )
      }
    />
  )
}
