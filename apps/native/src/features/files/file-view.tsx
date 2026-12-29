import { useEffect, useMemo, useState } from 'react'

import { FlatList, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'

import { MenuView } from '@expo/ui/community/menu'
import { Trans, useLingui } from '@lingui/react/macro'
import { CAPABILITY_FILE_PIECES, type ProjectView, type ResultFor } from '@mood-code/protocol'
import { type FileView as ShownAs, fileViewOf, hasBothViews, previewKind } from '@mood-code/viewers/kinds'
import * as Clipboard from 'expo-clipboard'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircleFace } from '@/components/glass'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request, setSettings } from '@/connection/session'
import { CodeLine } from '@/features/chat/code-block'
import { type Line, highlightLines, parserFor } from '@/features/files/highlight'
import { FilePreview } from '@/features/previews/file-preview'
import { formatSize } from '@/lib/size'
import { useCapability, useConnection } from '@/stores/connection'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

const MAX_BYTES = 1024 * 1024
const LINE_HEIGHT = 22
const GUTTER = 45
// Menlo advance width at 12.5 pt; sizes the horizontal scroll without measuring every line.
const CHAR_WIDTH = 7.53

type Loaded = ResultFor<'fileRead'>

// How many lines stand above the marked one when the file opens.
const LINES_ABOVE = 5

type Props = {
  project: ProjectView | undefined
  path: string
  // `line` counts from 1 and `column` from 0.
  mark?: { line: number; column: number; length: number }
}

export function FileView({ project, path, mark }: Props) {
  const theme = useTheme()
  const { t, i18n } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { width } = useWindowDimensions()
  const projectId = project?.id
  const [file, setFile] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  // A line to show is in the code.
  const [picked, setPicked] = useState<ShownAs | undefined>(mark ? 'code' : undefined)
  const [isOnline, setOnline] = useState(false)

  const canPreview = useCapability(CAPABILITY_FILE_PIECES)
  const fileViews = useConnection((state) => state.settings.fileViews)
  const kind = canPreview ? previewKind(path) : null
  const shownAs = kind === null ? 'code' : fileViewOf(path, picked, fileViews)

  useEffect(() => {
    if (!projectId || shownAs !== 'code') return
    let isCurrent = true
    request({ type: 'fileRead', projectId, path, maxBytes: MAX_BYTES }).then(
      (loaded) => {
        if (!isCurrent) return
        setError(null)
        setFile(loaded)
      },
      (failure: unknown) => {
        if (isCurrent) setError(errorMessage(failure))
      }
    )
    return () => {
      isCurrent = false
    }
  }, [projectId, path, attempt, shownAs])

  const lines = useMemo<Line[]>(
    () => (file?.text == null ? [] : highlightLines(file.text, parserFor(path))),
    [file, path]
  )
  const contentWidth = useMemo(() => {
    const longest = (file?.text ?? '').split('\n').reduce((max, line) => Math.max(max, line.length), 0)
    return Math.max(width, GUTTER + 8 + longest * CHAR_WIDTH + 24)
  }, [file, width])

  const name = path.split('/').pop() ?? path
  const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  const subtitle = [project?.name, folder].filter(Boolean).join(' · ')

  const fileText = file?.text
  const actions = [
    ...(kind !== null && hasBothViews(path)
      ? [
          shownAs === 'code'
            ? { id: 'rendered', title: t`Show preview`, image: 'eye' as const }
            : { id: 'code', title: t`Show code`, image: 'chevron.left.forwardslash.chevron.right' as const }
        ]
      : []),
    ...(kind === 'html' && shownAs === 'rendered'
      ? [
          {
            id: 'online',
            title: isOnline ? t`Block web content` : t`Allow web content`,
            image: 'network' as const
          }
        ]
      : []),
    { id: 'path', title: t`Copy path`, image: 'doc.on.doc' as const },
    ...(shownAs === 'code' && fileText != null
      ? [{ id: 'contents', title: t`Copy contents`, image: 'doc.on.clipboard' as const }]
      : [])
  ]

  const show = (view: ShownAs) => {
    setPicked(view)
    if (kind !== null) setSettings({ fileViews: { ...fileViews, [kind]: view } })
  }

  const runAction = (id: string) => {
    if (id === 'rendered' || id === 'code') show(id)
    if (id === 'online') setOnline(!isOnline)
    if (id === 'path') void Clipboard.setStringAsync(path)
    if (id === 'contents' && fileText != null) void Clipboard.setStringAsync(fileText)
  }

  const renderLine = ({ item, index }: { item: Line; index: number }) => (
    <View style={{ flexDirection: 'row', height: LINE_HEIGHT }}>
      {index + 1 === mark?.line ? (
        <>
          <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.tint, opacity: 0.16 }]} />
          <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, backgroundColor: theme.tint }} />
        </>
      ) : null}
      <View style={{ width: GUTTER, alignItems: 'flex-end' }}>
        <Text
          style={{ fontFamily: FONTS.mono, fontSize: 12.5, lineHeight: LINE_HEIGHT, color: theme.syntax.lineNumber }}
        >
          {index + 1}
        </Text>
      </View>
      <View style={{ paddingLeft: 8 }}>
        <CodeLine line={item} syntax={theme.syntax} size={12.5} />
      </View>
    </View>
  )

  let body
  if (!projectId) body = <StateView title={t`No project`} message={t`There is no project to read it from.`} />
  else if (kind !== null && shownAs === 'rendered')
    body = <FilePreview key={path} projectId={projectId} path={path} kind={kind} isOnline={isOnline} />
  else if (error)
    body = (
      <StateView
        title={t`Could not open the file`}
        message={error}
        action={{
          label: t`Try again`,
          onPress: () => {
            setError(null)
            setAttempt((count) => count + 1)
          }
        }}
      />
    )
  else if (!file) body = <StateView loading message={t`Opening…`} />
  else if (file.binary || file.text === null) {
    const size = formatSize(file.size, i18n.locale)
    body = <StateView title={t`Binary file`} message={t`${name} is ${size} and can’t be shown as text.`} />
  } else {
    const shown = formatSize(file.text.length, i18n.locale)
    const total = formatSize(file.size, i18n.locale)
    const first = mark ? Math.min(Math.max(0, mark.line - 1 - LINES_ABOVE), Math.max(0, lines.length - 1)) : 0
    const markEnd = mark ? GUTTER + 8 + (mark.column + mark.length) * CHAR_WIDTH : 0
    const left = Math.min(Math.max(0, markEnd - width * 0.8), contentWidth - width)
    body = (
      <ScrollView contentOffset={{ x: left, y: 0 }} horizontal bounces={false} showsHorizontalScrollIndicator>
        <FlatList
          style={{ width: contentWidth }}
          data={lines}
          keyExtractor={(_, index) => String(index)}
          renderItem={renderLine}
          getItemLayout={(_, index) => ({ length: LINE_HEIGHT, offset: LINE_HEIGHT * index, index })}
          initialNumToRender={60}
          initialScrollIndex={first}
          windowSize={15}
          contentContainerStyle={{ paddingTop: headerInset + 8, paddingBottom: insets.bottom + 24 }}
          ListFooterComponent={
            file.truncated ? (
              <Txt
                variant='caption'
                tone='secondary'
                style={{ paddingLeft: GUTTER + 8, paddingTop: 12, width: width - GUTTER - 24 }}
              >
                <Trans>
                  Showing the first {shown} of {total}. Open it on the desktop to see the rest.
                </Trans>
              </Txt>
            ) : undefined
          }
        />
      </ScrollView>
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: shownAs === 'code' ? theme.surfaceCode : theme.background }}>
      {body}
      <ScreenHeader
        title={name}
        subtitle={subtitle}
        right={
          <MenuView
            title={name}
            actions={actions}
            colorScheme={theme.scheme}
            onPressAction={({ nativeEvent }) => runAction(nativeEvent.event)}
          >
            <View accessible accessibilityRole='button' accessibilityLabel={t`File actions`}>
              <GlassCircleFace icon='ellipsis' />
            </View>
          </MenuView>
        }
      />
    </View>
  )
}
