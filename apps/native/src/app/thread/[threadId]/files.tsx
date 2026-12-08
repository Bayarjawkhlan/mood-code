import { useCallback, useEffect, useMemo, useState } from 'react'

import { ActivityIndicator, FlatList, KeyboardAvoidingView, Pressable, View } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import type { FileEntry } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Icon } from '@/components/icon'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { SearchField } from '@/components/search-field'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { FileIcon } from '@/features/files/file-icon'
import { useKeyboardVisible } from '@/lib/use-keyboard-visible'
import { useProject, useThread } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

type Folder = { state: 'loading' } | { state: 'error'; message: string } | { state: 'loaded'; entries: FileEntry[] }

type Row = {
  path: string
  name: string
  depth: number
  kind: FileEntry['kind']
  open: boolean
  folder: Folder | undefined
}

const INDENT = 18

function join(parent: string, name: string) {
  return parent ? `${parent}/${name}` : name
}

function ancestors(path: string) {
  const parts = path.split('/')
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join('/'))
}

function sortEntries(entries: FileEntry[]) {
  return entries.slice().sort((a, b) => {
    const aDir = a.kind === 'directory'
    const bDir = b.kind === 'directory'
    if (aDir !== bDir) return aDir ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  })
}

export default function FilesScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { threadId } = useLocalSearchParams<{ threadId: string }>()
  const thread = useThread(threadId)
  const project = useProject(thread?.projectId)
  const projectId = thread?.projectId ?? null
  const [folders, setFolders] = useState<Record<string, Folder>>({})
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [query, setQuery] = useState('')
  const keyboard = useKeyboardVisible()

  const load = useCallback(
    async (path: string) => {
      if (!projectId) return
      setFolders((current) => ({ ...current, [path]: { state: 'loading' } }))
      try {
        const result = await request({ type: 'fileList', projectId, path })
        setFolders((current) => ({ ...current, [path]: { state: 'loaded', entries: sortEntries(result.entries) } }))
      } catch (error) {
        setFolders((current) => ({ ...current, [path]: { state: 'error', message: errorMessage(error) } }))
      }
    },
    [projectId]
  )

  useEffect(() => {
    void load('')
  }, [load])

  const toggle = (path: string) => {
    const next = new Set(expanded)
    if (next.has(path)) next.delete(path)
    else {
      next.add(path)
      if (folders[path]?.state !== 'loaded') void load(path)
    }
    setExpanded(next)
  }

  const rows = useMemo(() => {
    const list: Row[] = []
    const needle = query.trim().toLowerCase()
    if (needle) {
      for (const [parent, folder] of Object.entries(folders)) {
        if (folder.state !== 'loaded') continue
        for (const entry of folder.entries) {
          const path = join(parent, entry.name)
          if (entry.name.toLowerCase().includes(needle))
            list.push({ path, name: path, depth: 0, kind: entry.kind, open: false, folder: undefined })
        }
      }
      return list.sort((a, b) => a.path.localeCompare(b.path))
    }
    const walk = (parent: string, depth: number) => {
      const folder = folders[parent]
      if (folder?.state !== 'loaded') return
      for (const entry of folder.entries) {
        const path = join(parent, entry.name)
        const open = entry.kind === 'directory' && expanded.has(path)
        list.push({ path, name: entry.name, depth, kind: entry.kind, open, folder: folders[path] })
        if (open) walk(path, depth + 1)
      }
    }
    walk('', 0)
    return list
  }, [folders, expanded, query])

  const root = folders['']

  const openRow = (row: Row) => {
    if (row.kind !== 'directory') {
      router.push({ pathname: '/thread/[threadId]/file', params: { threadId, path: row.path } })
      return
    }
    if (query) {
      setQuery('')
      setExpanded((current) => new Set([...current, ...ancestors(row.path), row.path]))
      if (folders[row.path]?.state !== 'loaded') void load(row.path)
      return
    }
    toggle(row.path)
  }

  const renderRow = ({ item }: { item: Row }) => {
    const directory = item.kind === 'directory'
    return (
      <View>
        <Pressable
          onPress={() => openRow(item)}
          accessibilityRole='button'
          accessibilityState={directory ? { expanded: item.open } : undefined}
          style={({ pressed }) => ({
            height: 42,
            flexDirection: 'row',
            alignItems: 'center',
            paddingLeft: 17 + item.depth * INDENT,
            paddingRight: 17,
            backgroundColor: pressed ? theme.surfaceGroup : 'transparent'
          })}
        >
          <View style={{ width: 18 }}>
            {directory ? (
              <Icon
                name={item.open ? 'chevronDown' : 'chevronRight'}
                size={12}
                color={theme.textSecondary}
                weight='semibold'
              />
            ) : null}
          </View>
          <View style={{ width: 23, alignItems: 'center', marginRight: 6 }}>
            {directory ? <Icon name='folder' size={17} color={theme.textSecondary} /> : <FileIcon name={item.name} />}
          </View>
          <Txt tone='secondary' numberOfLines={1} ellipsizeMode='middle' style={{ flex: 1 }}>
            {item.name}
          </Txt>
          {item.kind === 'symlink' ? <Icon name='link' size={12} color={theme.textTertiary} /> : null}
          {item.open && item.folder?.state === 'loading' ? (
            <ActivityIndicator size='small' color={theme.textSecondary} />
          ) : null}
        </Pressable>
        {item.open && item.folder?.state === 'error' ? (
          <Pressable
            onPress={() => void load(item.path)}
            style={{ paddingLeft: 58 + item.depth * INDENT, paddingBottom: 8 }}
          >
            <Txt variant='caption' tone='danger'>
              {item.folder.message} <Trans>Tap to retry.</Trans>
            </Txt>
          </Pressable>
        ) : null}
        {item.open && item.folder?.state === 'loaded' && item.folder.entries.length === 0 ? (
          <Txt
            variant='caption'
            tone='tertiary'
            style={{ paddingLeft: 58 + (item.depth + 1) * INDENT, paddingBottom: 8 }}
          >
            <Trans>Empty folder</Trans>
          </Txt>
        ) : null}
      </View>
    )
  }

  return (
    <KeyboardAvoidingView
      behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.background }}
    >
      <View style={{ flex: 1 }}>
        {!projectId ? (
          <StateView title={t`No project`} message={t`This thread has no project, so there are no files to show.`} />
        ) : !root || root.state === 'loading' ? (
          <StateView loading message={t`Loading files…`} />
        ) : root.state === 'error' ? (
          <StateView
            title={t`Could not list files`}
            message={root.message}
            action={{ label: t`Try again`, onPress: () => void load('') }}
          />
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(row) => row.path}
            renderItem={renderRow}
            keyboardDismissMode='on-drag'
            keyboardShouldPersistTaps='handled'
            contentContainerStyle={{ paddingTop: headerInset + 6, paddingBottom: insets.bottom + 100 }}
            ListEmptyComponent={
              <Txt tone='secondary' style={{ textAlign: 'center', paddingTop: 60, paddingHorizontal: 40 }}>
                {query ? t`No loaded file matches. Open more folders to search inside them.` : t`This folder is empty.`}
              </Txt>
            }
          />
        )}
        <View
          style={{ position: 'absolute', left: 28, right: 28, bottom: keyboard ? 8 : Math.max(insets.bottom, 12) + 4 }}
        >
          <SearchField value={query} onChangeText={setQuery} placeholder={t`Search files`} style={{ height: 48 }} />
        </View>
        <ScreenHeader title={t`Files`} subtitle={project?.name} />
      </View>
    </KeyboardAvoidingView>
  )
}
