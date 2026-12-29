import { useMemo } from 'react'

import { useLingui } from '@lingui/react'
import type { DatabaseQuery } from '@mood-code/protocol'
import { extensionOf } from '@mood-code/viewers/kinds'
import type { File, FileHandle } from 'expo-file-system'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useHeaderInset } from '@/components/screen-header'
import { request } from '@/connection/session'
import { inlineModel } from '@/features/previews/assets'
import { readBeside } from '@/features/previews/file-copy'
import { viewerMessages } from '@/features/previews/labels'
import ViewerDom, { type SharedKind } from '@/features/previews/viewer-dom'
import { useTheme } from '@/theme/use-theme'

const PIECE_BYTES = 512 * 1024

// `String.fromCharCode` takes its bytes as arguments, and Hermes allows only so many.
const CHUNK = 8 * 1024

function toBase64(bytes: Uint8Array) {
  let binary = ''
  for (let at = 0; at < bytes.length; at += CHUNK) binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK))
  return btoa(binary)
}

function pieceReader(projectId: string, path: string, file: File) {
  let handle: FileHandle | null = null
  let model: Promise<Uint8Array> | null = null

  const fromModel = async () => {
    const readBase64 = async (beside: string) => (await readBeside(projectId, beside))?.base64() ?? null
    return new TextEncoder().encode(await inlineModel(await file.text(), path, readBase64))
  }

  return async (index: number) => {
    const offset = index * PIECE_BYTES
    if (extensionOf(path) === 'gltf') {
      model ??= fromModel()
      const bytes = (await model).subarray(offset, offset + PIECE_BYTES)
      return bytes.length === 0 ? null : toBase64(bytes)
    }
    handle ??= file.open()
    handle.offset = offset
    const bytes = await handle.readBytes(PIECE_BYTES)
    if (bytes.length > 0) return toBase64(bytes)
    handle.close()
    handle = null
    return null
  }
}

type Props = { projectId: string; path: string; kind: SharedKind; file: File | null }

export function SharedViewer({ projectId, path, kind, file }: Props) {
  const theme = useTheme()
  const { i18n } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()

  const readPiece = useMemo(
    () => (file === null ? () => Promise.resolve(null) : pieceReader(projectId, path, file)),
    [projectId, path, file]
  )
  const messages = useMemo(() => viewerMessages(i18n), [i18n])
  const colors = {
    '--background': theme.background,
    '--foreground': theme.text,
    '--muted-foreground': theme.textSecondary,
    '--destructive': theme.danger,
    '--panel': theme.panel,
    '--raise': theme.raise,
    '--line': theme.line,
    '--line2': theme.line2,
    '--fg2': theme.fg2,
    '--signal': theme.signal,
    '--ring': theme.signal,
    '--code-font-family': 'ui-monospace, Menlo, monospace'
  }

  const readTables = async () => (await request({ type: 'databaseTables', projectId, path })).tables
  const readRows = async (query: DatabaseQuery) =>
    (await request({ type: 'databaseRows', projectId, path, query })).page

  return (
    <ViewerDom
      // The page lives as long as its WebView; another language or theme reaches it as new props.
      key={file?.uri ?? path}
      kind={kind}
      name={path.split('/').pop() ?? path}
      extension={extensionOf(path)}
      isDark={theme.scheme === 'dark'}
      colors={colors}
      locale={i18n.locale}
      messages={messages}
      readPiece={readPiece}
      readTables={readTables}
      readRows={readRows}
      dom={{
        useExpoDOMWebView: false,
        scrollEnabled: false,
        style: { flex: 1, marginTop: headerInset, marginBottom: insets.bottom, backgroundColor: theme.background }
      }}
    />
  )
}
