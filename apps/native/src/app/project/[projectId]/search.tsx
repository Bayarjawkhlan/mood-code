import { useMemo, useState } from 'react'

import { ActivityIndicator, FlatList, Keyboard, Pressable, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { type FileSearchMatch, MAX_FILE_PATTERN_CHARS } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Icon } from '@/components/icon'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { SearchField } from '@/components/search-field'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { FileIcon } from '@/features/files/file-icon'
import { type FileRow, fileRows, shortBefore } from '@/features/search/file-rows'
import { MarkedText } from '@/features/search/marked-text'
import { useFileSearch } from '@/features/search/use-file-search'
import { useConnection } from '@/stores/connection'
import { useProject } from '@/stores/threads'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const TOOLS_HEIGHT = 112

type OptionProps = { face: string; label: string; on: boolean; onToggle: () => void }

function Option({ face, label, on, onToggle }: OptionProps) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync()
        onToggle()
      }}
      accessibilityRole='switch'
      accessibilityLabel={label}
      accessibilityState={{ checked: on }}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => ({
        height: 36,
        paddingHorizontal: 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: on ? theme.tint : theme.line2,
        backgroundColor: on ? theme.tintMuted : 'transparent',
        opacity: pressed ? 0.6 : 1
      })}
    >
      <Txt variant='caption' mono weight='semibold' tone={on ? 'primary' : 'secondary'} maxFontSizeMultiplier={1.2}>
        {face}
      </Txt>
      <Txt variant='caption' tone={on ? 'primary' : 'secondary'} maxFontSizeMultiplier={1.2} numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  )
}

function FileHeading({ row, onToggle }: { row: Extract<FileRow, { type: 'file' }>; onToggle: () => void }) {
  const theme = useTheme()
  const { path, count } = row.file
  const at = path.lastIndexOf('/')
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole='button'
      accessibilityLabel={`${path}, ${count}`}
      accessibilityState={{ expanded: row.open }}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingHorizontal: 17,
        paddingVertical: 7,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: pressed ? theme.selected : theme.surfaceGroup
      })}
    >
      <Icon name={row.open ? 'chevronDown' : 'chevronRight'} size={11} color={theme.textSecondary} weight='semibold' />
      <FileIcon name={path.slice(at + 1)} />
      <View style={{ flex: 1 }}>
        <Txt variant='meta' weight='medium' numberOfLines={1} ellipsizeMode='middle'>
          {path.slice(at + 1)}
        </Txt>
        {at > 0 ? (
          <Txt variant='caption' tone='secondary' numberOfLines={1} ellipsizeMode='head'>
            {path.slice(0, at)}
          </Txt>
        ) : null}
      </View>
      <Txt variant='caption' tone='secondary' mono>
        {count}
      </Txt>
    </Pressable>
  )
}

function MatchLine({ match, onOpen }: { match: FileSearchMatch; onOpen: () => void }) {
  const theme = useTheme()
  const { line, before, text, after } = match
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole='button'
      style={({ pressed }) => ({
        minHeight: 44,
        paddingRight: 17,
        paddingVertical: 8,
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 10,
        backgroundColor: pressed ? theme.surfaceGroup : 'transparent'
      })}
    >
      <Txt variant='caption' mono tone='tertiary' maxFontSizeMultiplier={1.2} style={{ width: 52, textAlign: 'right' }}>
        {line}
      </Txt>
      <MarkedText
        variant='codeSmall'
        mono
        tone='secondary'
        numberOfLines={2}
        style={{ flex: 1 }}
        parts={[{ text: shortBefore(before) }, { text, isMatch: true }, { text: after }]}
      />
    </Pressable>
  )
}

export default function ProjectSearchScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { projectId } = useLocalSearchParams<{ projectId: string }>()
  const project = useProject(projectId)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [pattern, setPattern] = useState('')
  const [options, setOptions] = useState({ matchCase: false, wholeWord: false, isRegex: false })
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  const { result, error, isWaiting, retry } = useFileSearch(projectId, { pattern, ...options })
  const rows = useMemo(() => fileRows(result?.files ?? [], folded), [folded, result])

  const toggleOption = (key: keyof typeof options) => setOptions((current) => ({ ...current, [key]: !current[key] }))
  const toggleFile = (path: string) =>
    setFolded((current) => {
      const next = new Set(current)
      if (!next.delete(path)) next.add(path)
      return next
    })
  const open = (path: string, { line, column, length }: FileSearchMatch) => {
    Keyboard.dismiss()
    router.push({
      pathname: '/project/[projectId]/file',
      params: { projectId, path, line: String(line), column: String(column), length: String(length) }
    })
  }

  const renderRow = ({ item }: { item: FileRow }) => {
    switch (item.type) {
      case 'file':
        return <FileHeading row={item} onToggle={() => toggleFile(item.id)} />
      case 'match':
        return <MatchLine match={item.match} onOpen={() => open(item.path, item.match)} />
      case 'rest':
        return (
          <Txt variant='caption' tone='secondary' style={{ paddingLeft: 62, paddingVertical: 8 }}>
            {plural(item.count, { one: '# more in this file', other: '# more in this file' })}
          </Txt>
        )
    }
  }

  const summary = () => {
    if (!result) return undefined
    const { matches, files, limited, stopped, leftOut } = result
    const found = t`${plural(matches, { one: '# match', other: '# matches' })} in ${plural(files.length, { one: '# file', other: '# files' })}`
    const notes = [
      limited ? t`There are more. Only the first are shown, so narrow the search down.` : null,
      stopped ? t`The search took too long and stopped, so some files were not read.` : null,
      leftOut > 0
        ? plural(leftOut, {
            one: '# file was left out, because it is too large or not text.',
            other: '# files were left out, because they are too large or not text.'
          })
        : null
    ].filter((note) => note !== null)
    return (
      <View style={{ paddingHorizontal: 17, paddingTop: 4, paddingBottom: 12, gap: 4 }}>
        <Txt variant='caption' tone='secondary'>
          {found}
        </Txt>
        {notes.map((note) => (
          <Txt key={note} variant='caption' color={theme.warning}>
            {note}
          </Txt>
        ))}
      </View>
    )
  }

  const body = () => {
    if (pattern === '')
      return (
        <StateView
          nearTop
          title={t`Search in files`}
          message={t`Looks through the text of every file in the project.`}
        />
      )
    if (!connected && !result)
      return <StateView nearTop title={t`Not connected`} message={t`Files are searched on the computer.`} />
    if (error !== null)
      return (
        <StateView
          nearTop
          title={t`Could not search`}
          message={error}
          action={{ label: t`Try again`, onPress: retry }}
        />
      )
    if (result?.problem) return <StateView nearTop title={t`This cannot be searched for`} message={result.problem} />
    if (!result) return <StateView nearTop loading message={t`Searching the files…`} />
    if (result.files.length === 0)
      return (
        <StateView
          nearTop
          title={isWaiting ? t`Searching the files…` : t`Nothing found`}
          message={
            result.stopped
              ? t`The search took too long and stopped, so some files were not read.`
              : t`No file has this text.`
          }
        />
      )
    return (
      <FlatList
        data={rows}
        keyExtractor={(row) => row.id}
        renderItem={renderRow}
        ListHeaderComponent={summary()}
        initialNumToRender={20}
        keyboardDismissMode='on-drag'
        keyboardShouldPersistTaps='handled'
        automaticallyAdjustKeyboardInsets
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
          value={pattern}
          onChangeText={(text) => setPattern(text.slice(0, MAX_FILE_PATTERN_CHARS))}
          placeholder={options.isRegex ? t`Regular expression` : t`Text in any file`}
          autoFocus
          style={{ height: 44 }}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Option face='Aa' label={t`Case`} on={options.matchCase} onToggle={() => toggleOption('matchCase')} />
          <Option face='ab|' label={t`Word`} on={options.wholeWord} onToggle={() => toggleOption('wholeWord')} />
          <Option face='.*' label={t`Regex`} on={options.isRegex} onToggle={() => toggleOption('isRegex')} />
          <View style={{ flex: 1 }} />
          {isWaiting ? <ActivityIndicator size='small' color={theme.textSecondary} /> : null}
        </View>
      </View>
      <ScreenHeader title={t`Search in files`} subtitle={project?.name} />
    </View>
  )
}
