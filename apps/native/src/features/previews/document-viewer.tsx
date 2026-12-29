import { useEffect, useMemo, useState } from 'react'

import { Image, Linking, Pressable, ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { localLink } from '@mood-code/viewers/documents'
import type { File } from 'expo-file-system'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { LinkContext, Markdown } from '@/features/chat/markdown'
import { type DocumentPart, documentParts } from '@/features/previews/document'
import { readBeside } from '@/features/previews/file-copy'

type Props = { projectId: string; path: string; file: File }

export function DocumentViewer({ projectId, path, file }: Props) {
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const [parts, setParts] = useState<DocumentPart[] | null>(null)

  useEffect(() => {
    let isCurrent = true
    void file.text().then((text) => {
      if (isCurrent) setParts(documentParts(text))
    })
    return () => {
      isCurrent = false
    }
  }, [file])

  const openLink = useMemo(() => {
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
    return (href: string) => {
      const local = localLink(href, folder, '')
      if (local === null) {
        if (/^https?:\/\//i.test(href)) void Linking.openURL(href)
        return
      }
      const target = local.path.split('/').filter(Boolean).join('/')
      const line = local.line === null ? {} : { line: String(local.line) }
      if (target !== '')
        router.push({ pathname: '/project/[projectId]/file', params: { projectId, path: target, ...line } })
    }
  }, [projectId, path])

  if (parts === null) return <StateView loading message={t`Opening…`} />
  if (parts.length === 0) return <StateView message={t`This file is empty.`} />
  return (
    <LinkContext value={openLink}>
      <ScrollView
        contentContainerStyle={{
          gap: 14,
          paddingTop: headerInset + 12,
          paddingBottom: insets.bottom + 32,
          paddingHorizontal: 20
        }}
      >
        {parts.map((part, index) =>
          part.type === 'text' ? (
            <Markdown key={index} text={part.text} />
          ) : (
            <DocumentImage key={index} projectId={projectId} path={path} {...part} onOpen={openLink} />
          )
        )}
      </ScrollView>
    </LinkContext>
  )
}

type DocumentImageProps = {
  projectId: string
  path: string
  address: string
  alt: string
  onOpen: (href: string) => void
}

function DocumentImage({ projectId, path, address, alt, onOpen }: DocumentImageProps) {
  const [uri, setUri] = useState<string | null>(null)
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null)
  const [hasFailed, setFailed] = useState(false)

  useEffect(() => {
    let isCurrent = true
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
    const local = localLink(address, folder, '')
    const target = local?.path.split('/').filter(Boolean).join('/')
    void (target ? readBeside(projectId, target) : Promise.resolve(null)).then((file) => {
      if (!isCurrent) return
      if (file) setUri(file.uri)
      else setFailed(true)
    })
    return () => {
      isCurrent = false
    }
  }, [projectId, path, address])

  if (hasFailed)
    return (
      <Txt variant='chat' tone='secondary' onPress={() => onOpen(address)} style={{ textDecorationLine: 'underline' }}>
        {alt || address}
      </Txt>
    )
  if (uri === null) return <View style={{ height: 120 }} />
  return (
    <Pressable onPress={() => onOpen(address)}>
      <Image
        accessible
        accessibilityLabel={alt || address}
        source={{ uri }}
        resizeMode='contain'
        onLoad={({ nativeEvent: { source } }) => setFrame({ width: source.width, height: source.height })}
        onError={() => setFailed(true)}
        style={
          frame
            ? { width: '100%', maxWidth: frame.width, aspectRatio: frame.width / frame.height }
            : { width: '100%', height: 120 }
        }
      />
    </Pressable>
  )
}
