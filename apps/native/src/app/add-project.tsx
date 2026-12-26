import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ActivityIndicator, FlatList, Pressable, ScrollView, type ScrollViewInstance, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { EnvironmentChoice, FolderView, ResultFor } from '@mood-code/protocol'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { SearchField } from '@/components/search-field'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { MenuValue } from '@/features/jobs/form-parts'
import { CancelHeader } from '@/features/jobs/sheet'
import { addFolder } from '@/features/projects/actions'
import { childPath, crumbs, matchFolders, shownPath } from '@/features/projects/folders'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { useBusy } from '@/lib/use-busy'
import { useConnection } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const HERE = ''

type Listed = { path: string; environmentId: string | null; result: ResultFor<'listFolders'> }

function Crumb({ name, last, onPress }: { name: string; last: boolean; onPress: () => void }) {
  const theme = useTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Pressable
        onPress={onPress}
        disabled={last}
        accessibilityRole='button'
        style={({ pressed }) => ({
          height: 44,
          paddingHorizontal: 6,
          justifyContent: 'center',
          opacity: pressed ? 0.5 : 1
        })}
      >
        <Txt
          variant='meta'
          weight={last ? 'semibold' : 'regular'}
          tone={last ? 'primary' : 'tint'}
          maxFontSizeMultiplier={1.4}
        >
          {name}
        </Txt>
      </Pressable>
      {last ? null : <Icon name='chevronRight' size={10} color={theme.chevron} weight='semibold' />}
    </View>
  )
}

function FolderRow({ folder, onOpen }: { folder: FolderView; onOpen: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { name, git, projectId } = folder
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole='button'
      accessibilityLabel={[name, git ? t`Git repository` : null, projectId ? t`added already` : null]
        .filter(Boolean)
        .join(', ')}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.selected : 'transparent' })}
    >
      <View style={{ minHeight: 48, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Icon name={git ? 'branch' : 'folder'} size={17} color={git ? theme.text : theme.textSecondary} />
        <Txt numberOfLines={1} ellipsizeMode='middle' weight={git ? 'medium' : 'regular'} style={{ flex: 1 }}>
          {name}
        </Txt>
        {projectId ? (
          <Txt variant='caption' tone='secondary' maxFontSizeMultiplier={1.4}>
            {t`Added`}
          </Txt>
        ) : null}
        <Icon name='chevronRight' size={12} color={theme.chevron} weight='semibold' />
      </View>
      <View style={{ height: 0.5, marginLeft: 49, backgroundColor: theme.separator }} />
    </Pressable>
  )
}

export default function AddProjectSheet() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [environments, setEnvironments] = useState<EnvironmentChoice[]>([])
  const [environmentId, setEnvironmentId] = useState<string | null>(null)
  const [path, setPath] = useState('')
  const [query, setQuery] = useState('')
  const [listed, setListed] = useState<Listed | null>(null)
  const [error, setError] = useState<string | null>(null)
  // What the folder above said about the one that is open.
  const [chosen, setChosen] = useState<FolderView | null>(null)
  const [busy, run] = useBusy()
  const trail = useRef<ScrollViewInstance>(null)
  const asked = useRef(0)

  useEffect(() => {
    if (!connected) return
    request({ type: 'listEnvironments' }).then(
      (result) => setEnvironments(result.environments),
      () => undefined
    )
  }, [connected])

  const load = useCallback(() => {
    const mine = ++asked.current
    request({ type: 'listFolders', path, ...(environmentId !== null && { environmentId }) }).then(
      (result) => {
        if (mine !== asked.current) return
        setError(null)
        setListed({ path, environmentId, result })
      },
      (failure: unknown) => {
        if (mine === asked.current) setError(errorMessage(failure))
      }
    )
  }, [environmentId, path])

  useEffect(() => {
    if (connected) load()
  }, [connected, load])

  const isCurrent = listed?.path === path && listed.environmentId === environmentId
  const folders = useMemo(
    () => (isCurrent && listed ? matchFolders(listed.result.folders, query) : []),
    [isCurrent, listed, query]
  )

  const go = (next: string, folder: FolderView | null) => {
    setQuery('')
    setError(null)
    setChosen(folder)
    setPath(next)
  }
  const parts = crumbs(path)
  const name = parts.at(-1)?.name ?? ''
  const added = chosen?.projectId

  const add = async () => {
    if (!(await confirmIdentity(t`Add ${name} as a project`))) return
    const result = await addFolder(path, environmentId)
    if (!result) return
    router.back()
    router.push({ pathname: '/project/[projectId]', params: { projectId: result.project.id } })
  }
  const openAdded = (projectId: string) => {
    router.back()
    router.push({ pathname: '/project/[projectId]', params: { projectId } })
  }

  const others = environments.filter((one) => one.environmentId !== null && one.connected)
  const computers = environments.filter((one) => one.environmentId === null || one.connected)
  const computer = environments.find((one) => one.environmentId === environmentId)
  const empty = () => {
    if (error !== null)
      return (
        <StateView
          title={t`Could not open this folder`}
          message={error}
          action={{ label: t`Try again`, onPress: load }}
        />
      )
    if (!isCurrent) return <ActivityIndicator style={{ paddingTop: 60 }} color={theme.textSecondary} />
    return (
      <Txt tone='secondary' style={{ textAlign: 'center', paddingTop: 60, paddingHorizontal: 40 }}>
        {query.trim() === '' ? t`No folders in here.` : t`No folder in here matches.`}
      </Txt>
    )
  }

  const footerHeight = Math.max(insets.bottom, 12) + 78
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={error === null ? folders : []}
        keyExtractor={(folder) => folder.name}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        automaticallyAdjustKeyboardInsets
        stickyHeaderIndices={[0]}
        initialNumToRender={20}
        ListHeaderComponent={
          <View style={{ backgroundColor: theme.background }}>
            <CancelHeader title={t`Add a project`} />
            {others.length > 0 ? (
              <View style={{ paddingHorizontal: 12, flexDirection: 'row' }}>
                <MenuValue
                  label={t`Computer`}
                  value={computer?.name ?? t`This computer`}
                  options={computers.map((one) => ({ id: one.environmentId ?? HERE, label: one.name }))}
                  selected={environmentId ?? HERE}
                  onChoose={(id) => {
                    setEnvironmentId(id === HERE ? null : id)
                    go('', null)
                  }}
                />
              </View>
            ) : null}
            <ScrollView
              ref={trail}
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps='handled'
              onContentSizeChange={() => trail.current?.scrollToEnd({ animated: false })}
              contentContainerStyle={{ paddingHorizontal: 14 }}
            >
              <Crumb name={t`Home`} last={path === ''} onPress={() => go('', null)} />
              {parts.map((part, index) => (
                <Crumb
                  key={part.path}
                  name={part.name}
                  last={index === parts.length - 1}
                  onPress={() => go(part.path, null)}
                />
              ))}
            </ScrollView>
            <View style={{ paddingHorizontal: 17, paddingBottom: 10 }}>
              <SearchField
                value={query}
                onChangeText={setQuery}
                placeholder={t`Find a folder in here`}
                style={{ height: 44 }}
              />
            </View>
            <View style={{ height: HAIRLINE, backgroundColor: theme.line }} />
          </View>
        }
        renderItem={({ item }) => <FolderRow folder={item} onOpen={() => go(childPath(path, item.name), item)} />}
        ListEmptyComponent={<View style={{ minHeight: 260 }}>{empty()}</View>}
        ListFooterComponent={
          isCurrent && listed.result.truncated ? (
            <Txt variant='caption' tone='secondary' style={{ padding: 20 }}>
              {t`This folder has more in it than the phone lists.`}
            </Txt>
          ) : undefined
        }
        contentContainerStyle={{ paddingBottom: footerHeight + 12 }}
      />
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingHorizontal: 17,
          paddingTop: 10,
          paddingBottom: Math.max(insets.bottom, 12),
          gap: 6,
          borderTopWidth: HAIRLINE,
          borderTopColor: theme.line,
          borderRadius: RADIUS,
          backgroundColor: theme.background
        }}
      >
        <Txt variant='caption' tone='secondary' numberOfLines={1} ellipsizeMode='head'>
          {path === '' ? t`Open the folder to add` : shownPath(path)}
        </Txt>
        {added ? (
          <Button label={t`Open project`} fill onPress={() => openAdded(added)} />
        ) : (
          <Button
            label={path === '' ? t`Add this folder` : t`Add “${name}”`}
            kind='primary'
            fill
            disabled={path === '' || busy || !connected || error !== null}
            onPress={() => run(add)}
          />
        )}
      </View>
    </View>
  )
}
