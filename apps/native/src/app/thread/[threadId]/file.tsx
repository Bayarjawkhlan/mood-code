import { useEffect, useMemo, useState } from 'react'

import { FlatList, ScrollView, Text, View, useWindowDimensions } from 'react-native'

import { MenuView } from '@expo/ui/community/menu'
import { Trans, useLingui } from '@lingui/react/macro'
import type { ResultFor } from '@mood-code/protocol'
import * as Clipboard from 'expo-clipboard'
import { useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircleFace } from '@/components/glass'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { CodeLine } from '@/features/chat/code-block'
import { type Line, highlightLines, parserFor } from '@/features/files/highlight'
import { useProject, useThread } from '@/stores/threads'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

const MAX_BYTES = 1024 * 1024
const LINE_HEIGHT = 22
const GUTTER = 45
// Menlo advance width at 12.5 pt; sizes the horizontal scroll without measuring every line.
const CHAR_WIDTH = 7.53

type Loaded = ResultFor<'fileRead'>

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function FileScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { width } = useWindowDimensions()
  const { threadId, path } = useLocalSearchParams<{ threadId: string; path: string }>()
  const thread = useThread(threadId)
  const project = useProject(thread?.projectId)
  const projectId = thread?.projectId ?? null
  const [file, setFile] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!projectId) return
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
  }, [projectId, path, attempt])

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
    { id: 'path', title: t`Copy path`, image: 'doc.on.doc' as const },
    ...(fileText != null ? [{ id: 'contents', title: t`Copy contents`, image: 'doc.on.clipboard' as const }] : [])
  ]

  const runAction = (id: string) => {
    if (id === 'path') void Clipboard.setStringAsync(path)
    if (id === 'contents' && fileText != null) void Clipboard.setStringAsync(fileText)
  }

  const renderLine = ({ item, index }: { item: Line; index: number }) => (
    <View style={{ flexDirection: 'row', height: LINE_HEIGHT }}>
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
  if (!projectId) body = <StateView title={t`No project`} message={t`This thread has no project.`} />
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
    const size = formatSize(file.size)
    body = <StateView title={t`Binary file`} message={t`${name} is ${size} and can’t be shown as text.`} />
  } else {
    const shown = formatSize(file.text.length)
    const total = formatSize(file.size)
    body = (
      <ScrollView horizontal bounces={false} showsHorizontalScrollIndicator>
        <FlatList
          style={{ width: contentWidth }}
          data={lines}
          keyExtractor={(_, index) => String(index)}
          renderItem={renderLine}
          getItemLayout={(_, index) => ({ length: LINE_HEIGHT, offset: LINE_HEIGHT * index, index })}
          initialNumToRender={60}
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
    <View style={{ flex: 1, backgroundColor: theme.surfaceCode }}>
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
